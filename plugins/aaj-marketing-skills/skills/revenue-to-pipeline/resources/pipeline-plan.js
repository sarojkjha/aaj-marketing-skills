#!/usr/bin/env node
/*
 * AAJ Revenue Plan: engine
 * Part of the "revenue-to-pipeline" Agent Skill.
 *
 * Works backward from a revenue target for a period to the wins, opportunities,
 * SQLs, MQLs and leads it takes, using the team's own conversion rates. Rates
 * come either typed in directly or derived from last period's stage counts.
 * With the team's own volumes, costs, budget, margin and sales capacity, it tests
 * the plan, says the most revenue those numbers support, and gives one verdict.
 * AAJ supplies no conversion rates and no benchmarks: every rate is yours.
 *
 * Usage
 *   node pipeline-plan.js                    # demo (Example Co., invented numbers)
 *   node pipeline-plan.js '<json-config>'    # your own
 *   node pipeline-plan.js --help
 *
 * Config (JSON). Money in one currency; rates as fractions (0.35 = 35%).
 *
 *   {
 *     "target": 600000,          // new revenue to win in the period
 *     "dealSize": 25000,         // average new revenue per win
 *     "periodMonths": 3,         // length of the period, whole months (1 to 36)
 *     "expected": 120000,        // optional: revenue you already expect from open pipeline (your own figure)
 *
 *     // Give your rates ONE of two ways:
 *     "last": {                  // (b) last period's counts, same names as the marketing-report skill
 *       "leads": 2400, "mqls": 840, "sqls": 300, "opps": 120, "wins": 30
 *     },
 *     "rates": {                 // (a) stage-to-stage rates, typed directly
 *       "leadsToMqls": 0.35, "mqlsToSqls": 0.36, "sqlsToOpps": 0.4, "oppsToWins": 0.25
 *     },
 *
 *     "salesCycleDays": 75,      // optional: days from the top stage of your funnel to a win
 *     "current": {               // optional: what each stage produces per month now
 *       "leads": 450, "mqls": 160, "sqls": 70, "opps": 20
 *     },
 *     "period": "Q1 2027",       // optional label
 *     "currency": "$",           // optional
 *
 *     // Optional, added in 1.1.0. Every figure is your own; the engine holds none.
 *     "startMonth": "2027-01",   // labels the month-by-month plan (needs salesCycleDays); the engine never reads the clock
 *     "costPer": { "leads": 120 },   // what one unit at ONE stage of your plan costs to create, such as
 *                                //   {"leads":120}, {"opps":1500} or {"wins":9000} (cost per win)
 *     "budget": 150000,          // the budget you have for the period (needs costPer)
 *     "grossMargin": 0.8,        // gross margin on the deal size, with "recurring" (needs costPer)
 *     "recurring": true,         // true: the deal size is annual recurring revenue (gives payback months);
 *                                //   false: each deal is paid once (checks each win earns back its cost)
 *     "capacity": {              // your sales team this period
 *       "rampedReps": 5,         // reps at full productivity for the whole period
 *       "rampingReps": 2,        // optional: reps not yet at full productivity
 *       "rampingShare": 0.5,     // the share of a full quota a ramping rep carries this period (needs rampingReps)
 *       "annualQuota": 600000,   // a ramped rep's annual quota, in new revenue
 *       "attainment": 0.7,       // the share of quota you expect reps to reach
 *
 *       // Optional, added in 1.2.0: the team month by month. Every figure is yours.
 *       "hires": [1, 0, 0],      // new reps starting in each month of the period, month 1 first
 *       "rampMonths": 3,         // months a new rep takes to reach full quota, on a straight line (0: none)
 *       "rampProfile": [0, 0.25, 0.5, 0.75],  // or your own ramp instead: the share of a full
 *                                //   quota in each month of a new rep's tenure, then full quota
 *       "attritionPerYear": 0.2, // the share of reps you expect to leave in a year
 *       "backfillMonths": 2      // months a seat stays empty before its replacement starts
 *     }
 *   }
 *
 * Segments (added in 1.3.0). To plan by segment, give "segments" in place of the plan's own fields:
 *
 *   {
 *     "periodMonths": 3, "period": "Q1 2027", "startMonth": "2027-01", "currency": "$",
 *     "segments": [              // 2 to 6 segments, each a plan of its own with a "name"
 *       { "name": "SMB", "target": 240000, "dealSize": 12000, "rates": { ... }, "capacity": { ... } },
 *       { "name": "Mid-market", "target": 360000, "dealSize": 45000, "last": { ... }, "salesCycleDays": 120 }
 *     ]
 *   }
 *
 *   A segment takes every field of a plan but the four shared ones beside "segments": its own target,
 *   deal size, rates or counts, expected revenue, sales cycle, current volumes, cost, budget, margin and
 *   team (with its own ramp). Segments may use different stages. Each is planned on its own, exactly as
 *   it would be alone, and the engine then adds them up into one plan. Nothing is shared between
 *   segments: no reps, no budget, no leads.
 *
 * Stages, top to bottom: leads, mqls, sqls, opps, wins. Use any of them in that
 * order, ending at wins; a team with no MQL stage gives leads, sqls, opps, wins.
 * Rate names join two stages: leadsToMqls, leadsToSqls (no MQL stage), mqlsToSqls,
 * sqlsToOpps, oppsToWins, and so on. The rates must form one unbroken chain.
 *
 * Math
 *   still to win        = target - expected (never below 0)
 *   wins needed         = still to win / dealSize
 *   stage needed        = needed at the next stage / rate from this stage to the next
 *   rounding            = each count rounds UP, from the whole number below it
 *                         (you cannot win 0.4 of a deal); the exact figure is shown too
 *   per month           = rounded count / periodMonths, an average (one decimal)
 *   monthly gap         = per-month need - current monthly volume; the stage with the
 *                         largest gap as a share of its need is named
 *   rates from counts   = count at the next stage / count at this stage, last period
 *
 *   Added in 1.1.0, each shown only when its inputs are given:
 *   month by month      = the cycle in whole months is salesCycleDays / (365/12), rounded to the
 *                         nearest whole month; wins are spread evenly over the period (the running
 *                         total to month k is wins x k / months, rounded to the nearest whole win),
 *                         each month's wins take their share of the top stage, split the same way,
 *                         and that share is placed that many months before the wins it feeds
 *   plan cost           = count needed at the costPer stage x its cost
 *   cost per win        = plan cost / wins needed
 *   budget gap          = plan cost - budget; cover = budget / plan cost
 *   payback (recurring) = cost per win / (deal size x grossMargin / 12), in months
 *   gross profit (once) = deal size x grossMargin, compared with cost per win
 *   per ramped rep      = annualQuota / 12 x periodMonths x attainment
 *   rep equivalents     = rampedReps + rampingReps x rampingShare
 *   capacity            = rep equivalents x per ramped rep, compared with the whole target (reps
 *                         close the deals already open too); more reps = gap / per ramped rep, up
 *   levers              = for each rate, the plan again with that one rate 5 points higher (at most
 *                         100%): AAJ's step, the same as the pipeline-and-forecast engine, not a benchmark
 *   spend by month      = plan cost x that month's top-stage volume / the top-stage total: spend
 *                         is placed in the month the volume it pays for is created
 *   most supported      = the lowest of: expected + wins today's volume yields (each stage's
 *                         monthly volume x months x its rates down to a win, rounded down, the
 *                         lowest stage counting); expected + wins the budget buys (budget /
 *                         (cost / those rates), rounded down); and sales capacity
 *   verdict             = each check that has its inputs passes or falls short: pipeline volume
 *                         (current), budget (costPer and budget), sales capacity (capacity) and,
 *                         for one-time deals, whether each win earns back its cost (grossMargin)
 *
 *   Added in 1.2.0, the team month by month (with hires or attritionPerYear):
 *   ramp                = the share of a full quota in month k of a new rep's tenure (the month
 *                         they start is month 1): your rampProfile, or with rampMonths N a straight
 *                         line, k / (N + 1) while k <= N; full quota after that
 *   monthly attrition   = 1 - (1 - attritionPerYear)^(1/12), so twelve months lose exactly the
 *                         annual share; leavers are expected counts, not whole people
 *   team by month       = each month, every rep on the team carries their share (ramped 1, ramping
 *                         rampingShare, a new hire or replacement their ramp share), then the team
 *                         loses that month's attrition at the month's end; with backfillMonths B, a
 *                         seat left at the end of month t is filled again in month t + 1 + B, and
 *                         the replacement ramps; seats filled after the period are not counted
 *   capacity            = the sum over the months of rep equivalents x annualQuota / 12 x attainment
 *   more ramped reps    = the gap / what one more ramped rep closes in the period, with attrition
 *   hire by when        = with a ramp and a gap: for a start month from up to 6 months before the
 *                         period through its 3rd month, the gap / what one more hire starting then
 *                         closes in the period (its ramp, attrition and replacement), rounded up;
 *                         a hire before the period is on the team from month 1, with no attrition
 *                         before it
 *
 *   Added in 1.3.0, with "segments". Each segment is the plan above, on its own numbers. Then:
 *   totals              = the segments' targets, expected revenue, revenue still to win, wins and
 *                         revenue from whole wins, each added up; counts are rounded inside each
 *                         segment first, so a total is the sum of rounded counts
 *   share of target     = a segment's target / the total target
 *   blended deal size   = revenue from whole wins / wins, across the segments
 *   stage total         = the needed count at a stage, added over the segments that use that stage
 *   plan cost, budget   = added over the segments that give a cost; the budgets are compared with
 *                         the plan costs only when every one of those segments gives a budget
 *   capacity            = what the teams can close, added over the segments that give a team, against
 *                         those segments' targets; a rep closes in one segment only, so the gap is the
 *                         short segments' gaps added up, never netted against another team's room
 *   most supported      = the most each segment's numbers support, added up, when every segment has
 *                         at least one check; a segment with room does not lend it to another, so the
 *                         engine also says when the total covers the target while a segment does not
 *   month by month      = wins, and spend when every segment gives a cost, added by calendar month,
 *                         when every segment gives a sales cycle
 *   verdict             = short if any segment is short on a check; plan only if no segment has a
 *                         check; otherwise within reach, naming any segment with no check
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
// Every rate comes from the user. The engine holds no conversion rates and no benchmarks.
var STAGES = [
  { key: 'leads', label: 'Leads', one: 'lead', many: 'leads' },
  { key: 'mqls', label: 'MQLs', one: 'MQL', many: 'MQLs' },
  { key: 'sqls', label: 'SQLs', one: 'SQL', many: 'SQLs' },
  { key: 'opps', label: 'Opportunities', one: 'opportunity', many: 'opportunities' },
  { key: 'wins', label: 'Wins', one: 'win', many: 'wins' }
];
var STAGE_KEYS = STAGES.map(function (s) { return s.key; });
var FIELDS = ['target', 'dealSize', 'periodMonths', 'expected', 'rates', 'last', 'current', 'salesCycleDays', 'period', 'currency',
  'startMonth', 'costPer', 'budget', 'grossMargin', 'recurring', 'capacity'];
// 1.3.0: a plan by segment. Beside "segments" go only the shared fields; everything else is a segment's own.
var SHARED_FIELDS = ['periodMonths', 'period', 'currency', 'startMonth'];
var SEGMENT_FIELDS = ['name'].concat(FIELDS.filter(function (k) { return SHARED_FIELDS.indexOf(k) < 0; }));
var MIN_SEGMENTS = 2, MAX_SEGMENTS = 6, MAX_SEGMENT_NAME = 40;
var CAPACITY_FIELDS = ['rampedReps', 'rampingReps', 'rampingShare', 'annualQuota', 'attainment',
  'hires', 'rampMonths', 'rampProfile', 'attritionPerYear', 'backfillMonths'];
var BIG = 1e13;
var MAX_REPS = 100000;
var MAX_RAMP = 24;               // the longest ramp or backfill, in months
var HIRE_BEFORE = 6;             // hire by when: start months shown from up to this many months before the period
var HIRE_THROUGH = 3;            //   through this month of the period
var DAYS_PER_MONTH = 365 / 12;   // calendar average, used to state the period in days and the cycle in months
var LEVER_STEP = 0.05;           // AAJ's step for the levers, the same as pipeline-and-forecast: not a benchmark
var MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function cap(k) { return k.charAt(0).toUpperCase() + k.slice(1); }
function rateKey(from, to) { return from + 'To' + cap(to); }
var RATE_KEYS = [];
STAGE_KEYS.forEach(function (a, i) { STAGE_KEYS.slice(i + 1).forEach(function (b) { RATE_KEYS.push(rateKey(a, b)); }); });
function parseRateKey(k) {
  for (var i = 0; i < STAGE_KEYS.length; i++) for (var j = i + 1; j < STAGE_KEYS.length; j++) {
    if (rateKey(STAGE_KEYS[i], STAGE_KEYS[j]) === k) return { from: i, to: j };
  }
  return null;
}
function stageOf(k) { return STAGES[STAGE_KEYS.indexOf(k)]; }

// Round off floating-point noise (100.00000000001 -> 100) before rounding up.
function tidy(v) { return Math.round(v * 1e9) / 1e9; }
function up(v) { return Math.ceil(tidy(v)); }
function isNum(v) { return typeof v === 'number' && isFinite(v); }
function isObj(v) { return v != null && typeof v === 'object' && !Array.isArray(v); }

function inputError(errors) {
  var e = new Error(errors.map(function (x) { return x.message; }).join('\n'));
  e.errors = errors; e.isInputError = true;
  return e;
}

function normalise(cfg) {
  var errs = [];
  function err(field, message) { errs.push({ field: field, message: message }); }
  if (!isObj(cfg)) throw inputError([{ field: null, message: 'The config must be a JSON object.' }]);
  Object.keys(cfg).forEach(function (k) {
    if (FIELDS.indexOf(k) < 0) err(k, 'Unknown field "' + k + '". Allowed: ' + FIELDS.join(', ') + '.');
  });
  function money(k, required, allowZero) {
    var v = cfg[k];
    if (v == null) { if (required) err(k, '"' + k + '" is required.'); return null; }
    if (!isNum(v)) { err(k, '"' + k + '" must be a number (got ' + JSON.stringify(v) + ').'); return null; }
    if (v < 0 || (!allowZero && v === 0) || v > BIG) { err(k, '"' + k + '" must be ' + (allowZero ? '0 or more' : 'above 0') + ' (got ' + v + ').'); return null; }
    return v;
  }
  function whole(k, lo, hi, required) {
    var v = cfg[k];
    if (v == null) { if (required) err(k, '"' + k + '" is required.'); return null; }
    if (!isNum(v)) { err(k, '"' + k + '" must be a number (got ' + JSON.stringify(v) + ').'); return null; }
    if (v !== Math.floor(v) || v < lo || v > hi) { err(k, '"' + k + '" must be a whole number from ' + lo + ' to ' + hi + ' (got ' + v + ').'); return null; }
    return v;
  }
  // A currency label with a digit in it would run into every figure: "12" makes 300 read as 12300 (AAJ engine audit, Dec 13, 2026).
  if (cfg.currency != null && /\d/.test(String(cfg.currency))) err('currency', '"currency" is a label such as "$" or "EUR", with no digits (got ' + JSON.stringify(cfg.currency) + ').');
  var s = {
    target: money('target', true, false),
    dealSize: money('dealSize', true, false),
    periodMonths: whole('periodMonths', 1, 36, true),
    expected: money('expected', false, true),
    salesCycleDays: whole('salesCycleDays', 1, 1095, false),
    period: cfg.period == null ? null : String(cfg.period).slice(0, 40),
    currency: cfg.currency == null ? '$' : String(cfg.currency).slice(0, 4),
    rateSource: null, last: null, rates: null, current: null, chain: null
  };

  // Rates: typed (a) or from last period's counts (b), never both.
  if (cfg.rates != null && cfg.last != null) err('rates', 'Give "rates" or "last", not both: the engine would not know which to plan from.');
  else if (cfg.rates == null && cfg.last == null) err('rates', 'Give your conversion rates: either "rates" (typed) or "last" (last period\'s counts). The engine has no rates of its own.');
  else if (cfg.rates != null) {
    s.rateSource = 'entered';
    if (!isObj(cfg.rates)) err('rates', '"rates" must be an object such as {"sqlsToOpps":0.4,"oppsToWins":0.25}.');
    else {
      var links = [];
      Object.keys(cfg.rates).forEach(function (k) {
        var p = parseRateKey(k), v = cfg.rates[k];
        if (!p) { err('rates.' + k, 'Unknown rate "' + k + '". Rate names join two stages in order, such as leadsToMqls, leadsToSqls, sqlsToOpps, oppsToWins.'); return; }
        if (!isNum(v)) { err('rates.' + k, 'Rate "' + k + '" must be a number (got ' + JSON.stringify(v) + ').'); return; }
        if (v <= 0 || v > 1) { err('rates.' + k, 'Rate "' + k + '" must be above 0 and at most 1 (got ' + v + '). Write 35% as 0.35.'); return; }
        links.push({ key: k, from: p.from, to: p.to, rate: v });
      });
      if (!errs.length) {
        links.sort(function (a, b) { return a.from - b.from; });
        if (!links.length) err('rates', '"rates" is empty. Give at least the rate into wins, such as "oppsToWins".');
        for (var i = 0; i < links.length && !errs.length; i++) {
          if (i > 0 && links[i].from === links[i - 1].from) err('rates.' + links[i].key, 'Two rates start at ' + STAGES[links[i].from].label + ' ("' + links[i - 1].key + '" and "' + links[i].key + '"). Keep one.');
          else if (i > 0 && links[i].from !== links[i - 1].to) err('rates.' + links[i].key, 'The rates must form one chain: "' + links[i - 1].key + '" ends at ' + STAGES[links[i - 1].to].label + ', but the next rate, "' + links[i].key + '", starts at ' + STAGES[links[i].from].label + '.');
        }
        if (!errs.length && links[links.length - 1].to !== STAGE_KEYS.length - 1) {
          var end = links[links.length - 1].to, more = [];
          for (var m = end; m < STAGE_KEYS.length - 1; m++) more.push('"' + rateKey(STAGE_KEYS[m], STAGE_KEYS[m + 1]) + '"');
          err('rates', 'The chain must end at wins: the last rate, "' + links[links.length - 1].key + '", ends at ' + STAGES[end].label + '. Add the rates from ' + STAGES[end].label + ' down to wins, such as ' + more.join(' and ') + '.');
        }
        if (!errs.length) {
          s.rates = {}; links.forEach(function (l) { s.rates[l.key] = l.rate; });
          s.chain = [links[0].from].concat(links.map(function (l) { return l.to; })).map(function (i) { return STAGE_KEYS[i]; });
          s.links = links.map(function (l) { return { key: l.key, from: STAGE_KEYS[l.from], to: STAGE_KEYS[l.to], rate: l.rate }; });
        }
      }
    }
  } else {
    s.rateSource = 'last period';
    if (!isObj(cfg.last)) err('last', '"last" must be an object of last period\'s counts, such as {"opps":120,"wins":30}.');
    else {
      var given = [];
      Object.keys(cfg.last).forEach(function (k) {
        var v = cfg.last[k];
        if (STAGE_KEYS.indexOf(k) < 0) { err('last.' + k, 'Unknown stage "' + k + '" in "last". Stages: ' + STAGE_KEYS.join(', ') + '.'); return; }
        if (!isNum(v)) { err('last.' + k, '"last.' + k + '" must be a number (got ' + JSON.stringify(v) + ').'); return; }
        if (v < 0 || v !== Math.floor(v) || v > BIG) { err('last.' + k, '"last.' + k + '" must be a whole number, 0 or more (got ' + v + ').'); return; }
      });
      if (!errs.length) {
        STAGE_KEYS.forEach(function (k) { if (cfg.last[k] != null) given.push(k); });
        if (given.indexOf('wins') < 0) err('last.wins', '"last" needs "wins": the plan works back from the wins the target takes.');
        else if (given.length < 2) err('last', '"last" needs at least two stages, such as "opps" and "wins", to give a rate.');
        else if (cfg.last.wins === 0) err('last.wins', '"last.wins" is 0: with no wins last period there is no win rate to plan from.');
        else {
          for (var g = 1; g < given.length; g++) {
            if (cfg.last[given[g]] > cfg.last[given[g - 1]]) { err('last.' + given[g], stageOf(given[g]).label + ' (' + cfg.last[given[g]] + ') is more than ' + stageOf(given[g - 1]).label + ' (' + cfg.last[given[g - 1]] + ') last period; each stage should be no larger than the one above it.'); break; }
          }
        }
        if (!errs.length) {
          s.last = {}; given.forEach(function (k) { s.last[k] = cfg.last[k]; });
          s.chain = given;
          s.links = [];
          for (var h = 0; h < given.length - 1; h++) s.links.push({ key: rateKey(given[h], given[h + 1]), from: given[h], to: given[h + 1], rate: cfg.last[given[h + 1]] / cfg.last[given[h]] });
        }
      }
    }
  }

  if (cfg.current != null) {
    if (!isObj(cfg.current)) err('current', '"current" must be an object of monthly volumes, such as {"leads":450,"opps":20}.');
    else {
      var cur = {};
      Object.keys(cfg.current).forEach(function (k) {
        var v = cfg.current[k];
        if (STAGE_KEYS.indexOf(k) < 0) { err('current.' + k, 'Unknown stage "' + k + '" in "current". Stages: ' + STAGE_KEYS.join(', ') + '.'); return; }
        if (s.chain && s.chain.indexOf(k) < 0) { err('current.' + k, '"current.' + k + '" is not a stage in your rates (' + s.chain.join(', ') + ').'); return; }
        if (!isNum(v)) { err('current.' + k, '"current.' + k + '" must be a number (got ' + JSON.stringify(v) + ').'); return; }
        if (v < 0 || v > BIG) { err('current.' + k, '"current.' + k + '" must be 0 or more (got ' + v + ').'); return; }
        cur[k] = v;
      });
      if (!Object.keys(cfg.current).length) err('current', '"current" is empty. Leave it out, or give at least one stage\'s monthly volume.');
      s.current = cur;
    }
  }

  // 1.1.0: month by month, cost, budget, margin and sales capacity. All optional, all the user's own.
  if (cfg.startMonth != null) {
    if (typeof cfg.startMonth !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(cfg.startMonth)) err('startMonth', '"startMonth" must be a year and month such as "2027-01" (got ' + JSON.stringify(cfg.startMonth) + ').');
    else if (cfg.salesCycleDays == null) err('startMonth', '"startMonth" labels the month-by-month plan, which needs "salesCycleDays" to place the top of the funnel.');
    else s.startMonth = cfg.startMonth;
  }

  if (cfg.costPer != null) {
    if (!isObj(cfg.costPer)) err('costPer', '"costPer" must be an object with one stage and its cost, such as {"leads":120} or {"wins":9000}.');
    else {
      var ck = Object.keys(cfg.costPer);
      if (ck.length !== 1) err('costPer', '"costPer" takes one stage and its cost (got ' + ck.length + '). Give the stage whose cost you track, such as {"leads":120}.');
      else if (STAGE_KEYS.indexOf(ck[0]) < 0) err('costPer.' + ck[0], 'Unknown stage "' + ck[0] + '" in "costPer". Stages: ' + STAGE_KEYS.join(', ') + '.');
      else if (s.chain && s.chain.indexOf(ck[0]) < 0) err('costPer.' + ck[0], '"costPer.' + ck[0] + '" is not a stage in your rates (' + s.chain.join(', ') + ').');
      else {
        var cv = cfg.costPer[ck[0]];
        if (!isNum(cv)) err('costPer.' + ck[0], '"costPer.' + ck[0] + '" must be a number (got ' + JSON.stringify(cv) + ').');
        else if (cv <= 0 || cv > BIG) err('costPer.' + ck[0], '"costPer.' + ck[0] + '" must be above 0 (got ' + cv + ').');
        else s.costPer = { stage: ck[0], amount: cv };
      }
    }
  }

  s.budget = money('budget', false, true);
  if (cfg.budget != null && cfg.costPer == null) err('budget', '"budget" is compared with what the plan costs, which needs "costPer": the cost of one unit at a stage you track, such as {"leads":120}.');

  if (cfg.grossMargin != null) {
    var gm = cfg.grossMargin;
    if (!isNum(gm)) err('grossMargin', '"grossMargin" must be a number (got ' + JSON.stringify(gm) + ').');
    else if (gm <= 0 || gm > 1) err('grossMargin', '"grossMargin" must be above 0 and at most 1 (got ' + gm + '). Write 80% as 0.8.');
    else s.grossMargin = gm;
    if (cfg.costPer == null) err('grossMargin', '"grossMargin" is used with the plan\'s cost per win, which needs "costPer".');
    if (cfg.recurring == null) err('recurring', '"grossMargin" needs "recurring": true when the deal size is annual recurring revenue, false when each deal is paid once.');
  }
  if (cfg.recurring != null) {
    if (typeof cfg.recurring !== 'boolean') err('recurring', '"recurring" must be true or false (got ' + JSON.stringify(cfg.recurring) + ').');
    else if (cfg.grossMargin == null) err('recurring', '"recurring" goes with "grossMargin": give both, or neither.');
    else s.recurring = cfg.recurring;
  }

  if (cfg.capacity != null) {
    if (!isObj(cfg.capacity)) err('capacity', '"capacity" must be an object such as {"rampedReps":5,"annualQuota":600000,"attainment":0.7}.');
    else {
      var c = cfg.capacity, cap = {}, before = errs.length;
      Object.keys(c).forEach(function (k) {
        if (CAPACITY_FIELDS.indexOf(k) < 0) err('capacity.' + k, 'Unknown field "' + k + '" in "capacity". Allowed: ' + CAPACITY_FIELDS.join(', ') + '.');
      });
      var reps = function (k, required) {
        var v = c[k];
        if (v == null) { if (required) err('capacity.' + k, '"capacity.' + k + '" is required.'); return null; }
        if (!isNum(v)) { err('capacity.' + k, '"capacity.' + k + '" must be a number (got ' + JSON.stringify(v) + ').'); return null; }
        if (v !== Math.floor(v) || v < 0 || v > MAX_REPS) { err('capacity.' + k, '"capacity.' + k + '" must be a whole number from 0 to ' + MAX_REPS + ' (got ' + v + ').'); return null; }
        return v;
      };
      var share = function (k, required, what) {
        var v = c[k];
        if (v == null) { if (required) err('capacity.' + k, '"capacity.' + k + '" is required: ' + what + '.'); return null; }
        if (!isNum(v)) { err('capacity.' + k, '"capacity.' + k + '" must be a number (got ' + JSON.stringify(v) + ').'); return null; }
        if (v <= 0 || v > 1) { err('capacity.' + k, '"capacity.' + k + '" must be above 0 and at most 1 (got ' + v + '). Write 70% as 0.7.'); return null; }
        return v;
      };
      cap.rampedReps = reps('rampedReps', true);
      cap.rampingReps = reps('rampingReps', false);
      cap.rampingShare = share('rampingShare', false, '');
      cap.attainment = share('attainment', true, 'the share of quota you expect reps to reach, your own figure');
      var q = c.annualQuota;
      if (q == null) err('capacity.annualQuota', '"capacity.annualQuota" is required: a ramped rep\'s annual quota, in new revenue.');
      else if (!isNum(q)) err('capacity.annualQuota', '"capacity.annualQuota" must be a number (got ' + JSON.stringify(q) + ').');
      else if (q <= 0 || q > BIG) err('capacity.annualQuota', '"capacity.annualQuota" must be above 0 (got ' + q + ').');
      else cap.annualQuota = q;
      if (cap.rampingReps > 0 && c.rampingShare == null) err('capacity.rampingShare', '"capacity.rampingReps" needs "rampingShare": the share of a full quota a ramping rep carries this period, above 0 and at most 1.');
      if (c.rampingShare != null && !(c.rampingReps > 0)) err('capacity.rampingShare', '"capacity.rampingShare" applies to "rampingReps", which is 0 or left out.');

      // 1.2.0: the team month by month. Hires, ramp, attrition and backfill are all the user's own.
      if (c.hires != null) {
        if (!Array.isArray(c.hires)) err('capacity.hires', '"capacity.hires" must be a list of the new reps starting in each month of the period, month 1 first, such as [1, 0, 2] (got ' + JSON.stringify(c.hires) + ').');
        else if (!c.hires.length) err('capacity.hires', '"capacity.hires" is empty. Leave it out, or give the new reps starting in each month of the period, month 1 first.');
        else if (s.periodMonths != null && c.hires.length > s.periodMonths) err('capacity.hires', '"capacity.hires" has ' + c.hires.length + ' months, more than the ' + s.periodMonths + '-month period. Give one number for each month of the period, month 1 first.');
        else {
          var okH = true;
          c.hires.forEach(function (v, i) {
            if (!isNum(v) || v !== Math.floor(v) || v < 0 || v > MAX_REPS) { okH = false; err('capacity.hires', '"capacity.hires" month ' + (i + 1) + ' must be a whole number from 0 to ' + MAX_REPS + ' (got ' + JSON.stringify(v) + ').'); }
          });
          if (okH) cap.hires = c.hires.slice();
        }
      }
      var months = function (k) {
        var v = c[k];
        if (v == null) return null;
        if (!isNum(v)) { err('capacity.' + k, '"capacity.' + k + '" must be a number (got ' + JSON.stringify(v) + ').'); return null; }
        if (v !== Math.floor(v) || v < 0 || v > MAX_RAMP) { err('capacity.' + k, '"capacity.' + k + '" must be a whole number of months from 0 to ' + MAX_RAMP + ' (got ' + v + ').'); return null; }
        return v;
      };
      var rm = months('rampMonths');
      if (rm != null) cap.rampMonths = rm;
      if (c.rampProfile != null) {
        if (c.rampMonths != null) err('capacity.rampProfile', 'Give "capacity.rampMonths" (a straight line to full quota) or "capacity.rampProfile" (your own share for each month), not both.');
        else if (!Array.isArray(c.rampProfile) || !c.rampProfile.length || c.rampProfile.length > MAX_RAMP) err('capacity.rampProfile', '"capacity.rampProfile" must be a list of 1 to ' + MAX_RAMP + ' shares, one for each month of a new rep\'s tenure before full quota, such as [0, 0.25, 0.5, 0.75] (got ' + JSON.stringify(c.rampProfile) + ').');
        else {
          var okR = true;
          c.rampProfile.forEach(function (v, i) {
            if (!isNum(v) || v < 0 || v > 1) { okR = false; err('capacity.rampProfile', '"capacity.rampProfile" month ' + (i + 1) + ' must be a share from 0 to 1 (got ' + JSON.stringify(v) + '). Write 25% as 0.25.'); }
          });
          if (okR) cap.rampProfile = c.rampProfile.slice();
        }
      }
      if (c.attritionPerYear != null) {
        var ay = c.attritionPerYear;
        if (!isNum(ay)) err('capacity.attritionPerYear', '"capacity.attritionPerYear" must be a number (got ' + JSON.stringify(ay) + ').');
        else if (ay <= 0 || ay >= 1) err('capacity.attritionPerYear', '"capacity.attritionPerYear" must be above 0 and below 1 (got ' + ay + '). Write 20% a year as 0.2, or leave it out for none.');
        else cap.attritionPerYear = ay;
      }
      var bf = months('backfillMonths');
      var hasRamp = c.rampMonths != null || c.rampProfile != null;
      var hireSum = Array.isArray(c.hires) ? c.hires.reduce(function (a, v) { return a + (isNum(v) && v > 0 ? v : 0); }, 0) : 0;
      if (hireSum > 0 && !hasRamp) err('capacity.hires', '"capacity.hires" needs a ramp: "rampMonths", the months a new rep takes to reach full quota (0 for none), or "rampProfile", the share of a full quota in each month of tenure.');
      if (c.backfillMonths != null) {
        if (c.attritionPerYear == null) err('capacity.backfillMonths', '"capacity.backfillMonths" refills the seats reps leave, which needs "attritionPerYear".');
        else if (!hasRamp) err('capacity.backfillMonths', '"capacity.backfillMonths" needs a ramp for the replacements: "rampMonths" (0 for none) or "rampProfile".');
        else if (bf != null) cap.backfillMonths = bf;
      }
      if (cap.rampedReps === 0 && !(cap.rampingReps > 0) && !(hireSum > 0)) err('capacity', '"capacity" has no reps: give "rampedReps" above 0, "rampingReps" with "rampingShare", or "hires".');
      if (errs.length === before) {
        if (cap.rampingReps == null) cap.rampingReps = 0;
        s.capacity = cap;
      }
    }
  }

  if (errs.length) throw inputError(errs);
  return s;
}

// Spread a whole number evenly over n months: the running total at the end of month k is
// total x k / n rounded to the nearest whole number (halves up), and each month takes the step.
function spread(total, n) {
  var out = [], prev = 0;
  for (var k = 1; k <= n; k++) { var cum = Math.floor(tidy(total * k / n) + 0.5); out.push(cum - prev); prev = cum; }
  return out;
}
// Split a whole number in proportion to whole-number parts, by the same rounded running totals.
function shareOf(total, parts) {
  var sum = parts.reduce(function (a, b) { return a + b; }, 0), out = [], prev = 0, run = 0;
  parts.forEach(function (p) {
    run += p;
    var cum = sum ? Math.floor(tidy(total * run / sum) + 0.5) : 0;
    out.push(cum - prev); prev = cum;
  });
  return out;
}

// Month m of the period (1 is the first; 0 and below are before it), labelled from startMonth
// when given ("2027-01" makes month 1 "Jan 2027"), otherwise in words. Never reads the clock.
function monthLabel(startMonth, m) {
  if (startMonth) {
    var y = Number(startMonth.slice(0, 4)), mo = Number(startMonth.slice(5, 7)) - 1;
    var idx = mo + (m - 1), yy = y + Math.floor(idx / 12), mm = ((idx % 12) + 12) % 12;
    return MONTH_NAMES[mm] + ' ' + yy;
  }
  if (m >= 1) return 'Month ' + m;
  return (1 - m) + ' month' + (1 - m === 1 ? '' : 's') + ' before';
}

// 1.2.0: the share of a full quota in month k of a new rep's tenure (the month they start is month 1).
function rampShare(c, k) {
  if (c.rampProfile) return k <= c.rampProfile.length ? c.rampProfile[k - 1] : 1;
  var N = c.rampMonths || 0;
  return k <= N ? k / (N + 1) : 1;
}
// 1.2.0: the team month by month. Groups are {n, share} (ramped 1, ramping rampingShare) or {n, start}
// (a new hire, on the ramp from its start month). Each month every rep on the team carries their share,
// then the team loses that month's attrition; a seat left at the end of month t is filled again in month
// t + 1 + backfillMonths, and the replacement ramps. Counts are expected values, not whole people.
function teamByMonth(c, P, groups) {
  var a = c.attritionPerYear != null ? 1 - Math.pow(1 - c.attritionPerYear, 1 / 12) : 0;
  var B = c.backfillMonths, perMonthRep = c.annualQuota / 12 * c.attainment;
  var gs = groups.map(function (g) { return { n: g.n, share: g.share, start: g.start, refill: !!g.refill }; });
  var rows = [], revenue = 0, eqSum = 0, refillAfter = 0;
  for (var t = 1; t <= P; t++) {
    var row = { month: t, hires: 0, refills: 0, reps: 0, repEquivalents: 0, leaving: 0 };
    var on = gs.filter(function (g) { return g.start == null || g.start <= t; });
    on.forEach(function (g) {
      if (g.start === t) { if (g.refill) row.refills += g.n; else row.hires += g.n; }
      row.reps += g.n;
      row.repEquivalents += g.n * (g.share != null ? g.share : rampShare(c, t - g.start + 1));
    });
    on.forEach(function (g) { var d = g.n * a; row.leaving += d; g.n -= d; });
    if (B != null && row.leaving > 0) {
      if (t + 1 + B <= P) gs.push({ n: row.leaving, start: t + 1 + B, refill: true });
      else refillAfter += row.leaving;
    }
    row.revenue = row.repEquivalents * perMonthRep;
    revenue += row.revenue; eqSum += row.repEquivalents;
    rows.push(row);
  }
  return { monthlyRate: a, rows: rows, revenue: revenue, repEquivalents: eqSum / P, refillAfter: refillAfter };
}

// 1.2.0, shared with the AAJ tool so both say it the same way. The ramp in words, or null with no ramp.
function rampText(c) {
  var p = function (v) { return (Math.round(v * 1000) / 10).toFixed(1) + '%'; }, mo = function (n) { return n + ' month' + (n === 1 ? '' : 's'); };
  if (c.rampProfile) return 'your profile: ' + c.rampProfile.map(p).join(', ') + ' of a full quota in a new rep\'s first ' + mo(c.rampProfile.length) + ', then full quota';
  if (c.rampMonths == null) return null;
  if (!c.rampMonths) return 'none: a new rep carries a full quota from the first month';
  var sh = []; for (var k = 1; k <= c.rampMonths; k++) sh.push(p(k / (c.rampMonths + 1)));
  return 'a straight line over ' + mo(c.rampMonths) + ': ' + sh.join(', ') + ' of a full quota, then full quota';
}
// When a hire starts, for a sentence: "in Jan 2027", "in month 1" or "2 months before the period".
function whenText(s, h) {
  if (s.startMonth) return 'in ' + h.label;
  return h.start < 1 ? h.label + ' the period' : 'in month ' + h.start;
}
// The hire-by row for a start month, or null.
function hireAt(r, m) {
  var hb = r.capacity && r.capacity.hireBy;
  if (!hb) return null;
  for (var i = 0; i < hb.length; i++) if (hb[i].start === m) return hb[i];
  return null;
}

// The counts needed at each stage, from the bottom up, rounding up at every stage.
function countsFor(chain, rateFrom, wins) {
  var n = chain.length, r = new Array(n);
  r[n - 1] = wins;
  for (var i = n - 2; i >= 0; i--) r[i] = up(r[i + 1] / rateFrom[chain[i]]);
  return r;
}

function runOne(cfg) {
  var s = normalise(cfg);
  var money = function (v) { return s.currency + Math.round(v).toLocaleString('en-US'); };
  var expected = s.expected == null ? 0 : s.expected;
  var remaining = Math.max(0, s.target - expected);
  var winsExact = remaining / s.dealSize;
  var chain = s.chain, n = chain.length;
  var rateFrom = {};
  s.links.forEach(function (l) { rateFrom[l.from] = l.rate; });

  var exact = new Array(n), rounded = new Array(n);
  exact[n - 1] = winsExact; rounded[n - 1] = up(winsExact);
  for (var i = n - 2; i >= 0; i--) {
    exact[i] = exact[i + 1] / rateFrom[chain[i]];
    rounded[i] = up(rounded[i + 1] / rateFrom[chain[i]]);
  }

  var stages = chain.map(function (k, idx) {
    var st = stageOf(k);
    var row = {
      stage: k, label: st.label,
      rateToNext: idx < n - 1 ? rateFrom[k] : null,
      next: idx < n - 1 ? chain[idx + 1] : null,
      neededExact: tidy(exact[idx]), needed: rounded[idx],
      roundedUp: tidy(exact[idx]) !== rounded[idx],
      perMonth: tidy(rounded[idx] / s.periodMonths),
      lastCount: s.last ? s.last[k] : null,
      current: s.current && s.current[k] != null ? s.current[k] : null
    };
    if (row.current != null) {
      row.gap = tidy(row.perMonth - row.current);
      row.gapShare = row.perMonth > 0 ? tidy(Math.max(0, row.gap) / row.perMonth) : 0;
      row.status = row.gap > 0 ? 'short' : 'covered';
    }
    return row;
  });

  var out = {
    inputs: s, rateSource: s.rateSource, stages: stages,
    target: s.target, expected: s.expected, remaining: remaining,
    winsExact: tidy(winsExact), wins: rounded[n - 1],
    revenueFromRoundedWins: rounded[n - 1] * s.dealSize,
    covered: remaining === 0,
    largestGap: null, leadTime: null, notes: []
  };

  // Monthly gap: name the stage furthest short of its need, as a share of that need.
  if (s.current) {
    var withGap = stages.filter(function (r) { return r.current != null; });
    var max = 0;
    withGap.forEach(function (r) { if (r.gapShare > max) max = r.gapShare; });
    out.gapStages = withGap.map(function (r) { return r.stage; });
    if (max > 0) {
      var top = withGap.filter(function (r) { return r.gapShare === max; });
      out.largestGap = { stages: top.map(function (r) { return r.stage; }), labels: top.map(function (r) { return r.label; }), share: max };
    }
  }

  // Lead time: when the top of the funnel has to be created, as a statement, not a date.
  if (s.salesCycleDays != null) {
    var d = s.salesCycleDays, pd = Math.round(s.periodMonths * DAYS_PER_MONTH), topSt = stageOf(chain[0]);
    out.leadTime = {
      days: d, periodDays: pd, topStage: chain[0], cycleLongerThanPeriod: d >= pd,
      text: 'At a ' + d + '-day cycle from a new ' + topSt.one + ' to a win, the ' + topSt.many + ' behind this period\'s wins have to be created between ' +
        d + ' days before the period starts and ' + d + ' days before it ends (the period is about ' + pd + ' days, counting a month as 365/12 days). ' +
        (d >= pd ? 'The cycle is as long as the period or longer, so all of them have to be created before the period starts.'
          : topSt.label + ' created in the last ' + d + ' days of the period close after it ends.') +
        ' This treats every deal as taking the same ' + d + ' days; real cycles vary.'
    };

    // Month by month: wins spread over the period, the top stage placed one cycle (in whole months) earlier.
    var lag = Math.round(tidy(d / DAYS_PER_MONTH)), P = s.periodMonths;
    var winsBy = spread(rounded[n - 1], P), topBy = shareOf(rounded[0], winsBy), months = [], createdBefore = 0;
    for (var m = 1 - lag; m <= P; m++) {
      var feeds = m + lag, create = feeds >= 1 && feeds <= P ? topBy[feeds - 1] : 0;
      months.push({ month: m, label: monthLabel(s.startMonth, m), inPeriod: m >= 1, create: create, wins: m >= 1 ? winsBy[m - 1] : 0 });
      if (m < 1) createdBefore += create;
    }
    out.schedule = { lagMonths: lag, cycleMonthsExact: tidy(d / DAYS_PER_MONTH), topStage: chain[0], topTotal: rounded[0], wins: rounded[n - 1], createdBefore: createdBefore, months: months };
  }

  // Cost, budget and margin.
  if (s.costPer) {
    var ci = chain.indexOf(s.costPer.stage), planCost = rounded[ci] * s.costPer.amount;
    out.cost = {
      stage: s.costPer.stage, unitCost: s.costPer.amount, units: rounded[ci], planCost: planCost,
      perMonth: tidy(planCost / s.periodMonths),
      costPerWin: rounded[n - 1] > 0 ? tidy(planCost / rounded[n - 1]) : null
    };
    if (s.budget != null) {
      out.cost.budget = s.budget;
      out.cost.gap = tidy(planCost - s.budget);
      out.cost.cover = planCost > 0 ? tidy(s.budget / planCost) : null;
      out.cost.status = s.budget >= planCost ? 'covered' : 'short';
    }
    if (s.grossMargin != null && out.cost.costPerWin != null) {
      var gp = s.dealSize * s.grossMargin;
      out.cost.grossProfitPerWin = tidy(gp);
      if (s.recurring) out.cost.paybackMonths = tidy(out.cost.costPerWin / (gp / 12));
      else out.cost.unitStatus = out.cost.costPerWin <= gp ? 'covered' : 'short';
    }
    // Spend by month: the plan cost placed in the month the top-stage volume it pays for is created.
    if (out.schedule) {
      var sb = 0;
      out.schedule.months.forEach(function (mm) {
        mm.spend = rounded[0] > 0 ? tidy(planCost * mm.create / rounded[0]) : 0;
        if (!mm.inPeriod) sb += mm.spend;
      });
      out.schedule.spendBefore = tidy(sb);
    }
  }

  // Sales capacity, against the whole target: reps close the deals already open too.
  if (s.capacity) {
    var c = s.capacity, perRep = c.annualQuota / 12 * s.periodMonths * c.attainment;
    var fte = c.rampedReps + c.rampingReps * (c.rampingShare || 0), capRev = fte * perRep;
    // 1.2.0: with hires or attrition, the team is counted month by month.
    var team = null, P = s.periodMonths;
    if (c.hires != null || c.attritionPerYear != null) {
      var groups = [{ n: c.rampedReps, share: 1 }];
      if (c.rampingReps > 0) groups.push({ n: c.rampingReps, share: c.rampingShare });
      (c.hires || []).forEach(function (h, i) { if (h > 0) groups.push({ n: h, start: i + 1 }); });
      team = teamByMonth(c, P, groups);
      capRev = tidy(team.revenue); fte = team.repEquivalents;
    }
    // What one more ramped rep closes in the period: with attrition (and a replacement), less than perRep.
    var perAdded = c.attritionPerYear != null ? teamByMonth(c, P, [{ n: 1, share: 1 }]).revenue : perRep;
    out.capacity = {
      perRampedRep: tidy(perRep), repEquivalents: tidy(fte), revenue: tidy(capRev), against: s.target,
      gap: tidy(s.target - capRev), status: capRev >= s.target ? 'covered' : 'short',
      moreRampedReps: capRev >= s.target ? 0 : up((s.target - capRev) / perAdded)
    };
    if (c.attritionPerYear != null) out.capacity.perAddedRampedRep = tidy(perAdded);
    if (team) {
      out.capacity.byMonth = {
        monthlyAttrition: tidy(team.monthlyRate),
        hires: (c.hires || []).reduce(function (a, v) { return a + v; }, 0),
        leaving: tidy(team.rows.reduce(function (a, r) { return a + r.leaving; }, 0)),
        refills: tidy(team.rows.reduce(function (a, r) { return a + r.refills; }, 0)),
        refillAfter: tidy(team.refillAfter),
        months: team.rows.map(function (r) {
          return { month: r.month, label: monthLabel(s.startMonth, r.month), hires: r.hires, refills: tidy(r.refills), reps: tidy(r.reps),
            repEquivalents: tidy(r.repEquivalents), leaving: tidy(r.leaving), revenue: tidy(r.revenue) };
        })
      };
    }
    // Hire by when: with a ramp and a gap, the hires that close the gap by the month they start.
    var RL = c.rampProfile ? c.rampProfile.length : c.rampMonths;
    if (RL != null && out.capacity.status === 'short') {
      var hb = [];
      for (var hm = 1 - Math.min(RL, HIRE_BEFORE); hm <= Math.min(P, HIRE_THROUGH); hm++) {
        var each = tidy(teamByMonth(c, P, [{ n: 1, start: hm }]).revenue);
        if (each > 0) hb.push({ start: hm, label: monthLabel(s.startMonth, hm), beforePeriod: hm < 1, eachCloses: each, hires: up(out.capacity.gap / each) });
      }
      if (hb.length) out.capacity.hireBy = hb;
    }
  }

  // What these numbers support: the most revenue each check allows, and the one that sets the limit.
  // Pipeline volume: today's monthly volume at a stage, over the period, carried down at your rates.
  // Budget: the wins the budget buys at the exact cost per win. Capacity: what the team can close.
  var toWins = function (k) { var p = 1; for (var j = chain.indexOf(k); j < n - 1; j++) p *= rateFrom[chain[j]]; return p; };
  var sup = [];
  if (s.current) {
    var best = null;
    chain.forEach(function (k) {
      if (s.current[k] == null) return;
      var w = Math.floor(tidy(s.current[k] * s.periodMonths * toWins(k)));
      if (!best || w < best.wins) best = { stage: k, label: stageOf(k).label, perMonth: s.current[k], wins: w };
    });
    sup.push({ key: 'pipeline', label: 'Pipeline volume', stage: best.stage, stageLabel: best.label, perMonth: best.perMonth, wins: best.wins, revenue: tidy(expected + best.wins * s.dealSize) });
  }
  if (out.cost && s.budget != null) {
    var perWin = out.cost.unitCost / toWins(out.cost.stage), bw = Math.floor(tidy(s.budget / perWin));
    sup.push({ key: 'budget', label: 'Budget', costPerWin: tidy(perWin), wins: bw, revenue: tidy(expected + bw * s.dealSize) });
  }
  if (out.capacity) sup.push({ key: 'capacity', label: 'Sales capacity', revenue: out.capacity.revenue });
  if (sup.length) {
    var low = Math.min.apply(null, sup.map(function (x) { return x.revenue; }));
    var lims = sup.filter(function (x) { return x.revenue === low; });
    out.supports = { items: sup, revenue: low, limits: lims.map(function (x) { return x.key; }), share: tidy(low / s.target), coversTarget: low >= s.target };
  }

  // Levers: the plan again with one rate 5 points higher, everything else as given.
  if (out.wins > 0) {
    out.levers = s.links.map(function (l) {
      var nr = Math.min(1, tidy(l.rate + LEVER_STEP)), rf = {};
      Object.keys(rateFrom).forEach(function (k) { rf[k] = rateFrom[k]; });
      rf[l.from] = nr;
      var r2 = countsFor(chain, rf, rounded[n - 1]);
      var lv = { key: l.key, from: l.from, to: l.to, rate: l.rate, newRate: nr, atMost: nr === 1, top: r2[0], fewer: rounded[0] - r2[0] };
      if (out.cost) { lv.planCost = r2[chain.indexOf(out.cost.stage)] * out.cost.unitCost; lv.saving = tidy(out.cost.planCost - lv.planCost); }
      return lv;
    }).filter(function (lv) { return lv.newRate > lv.rate; });
  }

  // Verdict: every check that has its inputs, passing or short.
  var checks = [];
  if (out.gapStages) checks.push({ key: 'pipeline', label: 'Pipeline volume', ok: !out.largestGap });
  if (out.cost && out.cost.status) checks.push({ key: 'budget', label: 'Budget', ok: out.cost.status === 'covered' });
  if (out.capacity) checks.push({ key: 'capacity', label: 'Sales capacity', ok: out.capacity.status === 'covered' });
  if (out.cost && out.cost.unitStatus) checks.push({ key: 'unit', label: 'Cost per win', ok: out.cost.unitStatus === 'covered' });
  var shortN = checks.filter(function (x) { return !x.ok; }).length;
  out.verdict = {
    status: !checks.length ? 'plan only' : shortN ? 'short' : 'within reach',
    checks: checks, short: shortN
  };

  if (out.covered) out.notes.push('The revenue you expect from open pipeline (' + money(expected) + ') meets the target, so on these numbers no new pipeline is needed this period. Check that the expected figure is weighted, not the full value of every open deal.');
  else if (s.expected != null) out.notes.push('Revenue expected from open pipeline is your own figure and is subtracted as given. If it is the full value of open deals rather than a weighted forecast, the plan understates what is needed.');
  if (s.rateSource === 'last period') out.notes.push('Rates come from last period\'s counts at each stage. Deals that crossed from one period into the next make these rates approximate; a cohort view (what share of a period\'s leads became wins, however long it took) is more exact when you have it.');
  if (out.wins > 0 && out.revenueFromRoundedWins > remaining) out.notes.push('Rounded up to whole wins, ' + out.wins + ' wins at the average deal size bring in ' + money(out.revenueFromRoundedWins) + ', more than the ' + money(remaining) + ' still to win.');
  return out;
}

// 1.3.0: a plan by segment. Each segment is run as a plan of its own, then the segments are added up.
// A name is printed on one line: control characters and runs of spaces become one space.
function segmentName(v) { return String(v).replace(/[\u0000-\u001F\u007F\s]+/g, ' ').trim(); }
function runSegments(cfg) {
  var errs = [];
  function err(field, message) { errs.push({ field: field, message: message }); }
  var beside = SHARED_FIELDS.map(function (k) { return '"' + k + '"'; }).join(', ');
  Object.keys(cfg).forEach(function (k) {
    if (k === 'segments' || SHARED_FIELDS.indexOf(k) >= 0) return;
    if (FIELDS.indexOf(k) >= 0) err(k, 'With "segments", "' + k + '" goes inside each segment, not beside them. Beside "segments" go only ' + beside + '.');
    else err(k, 'Unknown field "' + k + '". Beside "segments" go only ' + beside + '.');
  });
  var list = cfg.segments, names = [];
  var shape = '"segments" must be a list of ' + MIN_SEGMENTS + ' to ' + MAX_SEGMENTS + ' segments, each a plan of its own with a "name", such as [{"name":"SMB","target":240000,...},{"name":"Enterprise",...}]';
  if (!Array.isArray(list)) err('segments', shape + ' (got ' + (isObj(list) ? 'an object' : JSON.stringify(list)) + ').');
  else if (list.length < MIN_SEGMENTS) err('segments', list.length === 1
    ? '"segments" has 1 segment. Segments are parts of one plan: give ' + MIN_SEGMENTS + ' to ' + MAX_SEGMENTS + ', or plan the one on its own, without "segments".'
    : '"segments" is empty. Give ' + MIN_SEGMENTS + ' to ' + MAX_SEGMENTS + ' segments, or leave it out to plan without segments.');
  else if (list.length > MAX_SEGMENTS) err('segments', '"segments" has ' + list.length + ' segments, more than the ' + MAX_SEGMENTS + ' the engine adds up. Group the smallest together.');
  else {
    var seen = {};
    list.forEach(function (sg, i) {
      var at = 'segments[' + (i + 1) + ']';
      if (!isObj(sg)) { err(at, 'Segment ' + (i + 1) + ' must be an object with a "name" and its own plan, such as {"name":"SMB","target":240000,"dealSize":12000,"rates":{"oppsToWins":0.25}} (got ' + (Array.isArray(sg) ? 'a list' : JSON.stringify(sg)) + ').'); names.push(null); return; }
      var nm = null;
      if (sg.name == null || sg.name === '') err(at + '.name', 'Segment ' + (i + 1) + ' needs a "name", such as "SMB" or "Enterprise".');
      else if (typeof sg.name !== 'string') err(at + '.name', 'Segment ' + (i + 1) + ': "name" must be text (got ' + JSON.stringify(sg.name) + ').');
      else if (!segmentName(sg.name)) err(at + '.name', 'Segment ' + (i + 1) + ': "name" is blank. Give a name such as "SMB" or "Enterprise".');
      else if (segmentName(sg.name).length > MAX_SEGMENT_NAME) err(at + '.name', 'Segment ' + (i + 1) + ': "name" is ' + segmentName(sg.name).length + ' characters long. Keep it to ' + MAX_SEGMENT_NAME + ' or fewer.');
      else {
        nm = segmentName(sg.name);
        var key = nm.toLowerCase();
        if (seen[key]) { err(at + '.name', 'Two segments are named "' + nm + '" (segments ' + seen[key] + ' and ' + (i + 1) + '). Give each its own name.'); nm = null; }
        else seen[key] = i + 1;
      }
      names.push(nm);
      var who = nm ? 'Segment "' + nm + '"' : 'Segment ' + (i + 1);
      Object.keys(sg).forEach(function (k) {
        if (SHARED_FIELDS.indexOf(k) >= 0) err(at + '.' + k, who + ': "' + k + '" is shared by every segment. Give it once, beside "segments".');
        else if (k === 'segments') err(at + '.' + k, who + ': a segment cannot hold "segments" of its own.');
        else if (SEGMENT_FIELDS.indexOf(k) < 0) err(at + '.' + k, who + ': unknown field "' + k + '". Allowed: ' + SEGMENT_FIELDS.join(', ') + '.');
      });
    });
  }
  if (errs.length) throw inputError(errs);
  // The start month labels the month-by-month plans, so it needs at least one segment with a sales cycle.
  // A fault in it is reported with the segments' own, not ahead of them.
  var startOk = false;
  if (cfg.startMonth != null) {
    if (typeof cfg.startMonth !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(cfg.startMonth)) err('startMonth', '"startMonth" must be a year and month such as "2027-01" (got ' + JSON.stringify(cfg.startMonth) + ').');
    else if (Array.isArray(list) && !list.some(function (sg) { return isObj(sg) && sg.salesCycleDays != null; })) err('startMonth', '"startMonth" labels the month-by-month plan, which needs "salesCycleDays" in at least one segment to place the top of the funnel.');
    else startOk = true;
  }

  // Each segment, exactly as it would be planned alone. A fault in a shared field is reported once.
  var segs = [], sharedSeen = {};
  list.forEach(function (sg, i) {
    var one = {};
    Object.keys(sg).forEach(function (k) { if (k !== 'name') one[k] = sg[k]; });
    ['periodMonths', 'period', 'currency'].forEach(function (k) { if (cfg[k] != null) one[k] = cfg[k]; });
    if (startOk && sg.salesCycleDays != null) one.startMonth = cfg.startMonth;
    try { segs.push({ name: names[i], plan: runOne(one) }); }
    catch (e) {
      if (!e.isInputError) throw e;
      e.errors.forEach(function (x) {
        if (x.field && SHARED_FIELDS.indexOf(x.field) >= 0) { if (!sharedSeen[x.message]) { sharedSeen[x.message] = true; err(x.field, x.message); } }
        else err('segments[' + (i + 1) + ']' + (x.field ? '.' + x.field : ''), 'Segment "' + names[i] + '": ' + x.message);
      });
    }
  });
  if (errs.length) throw inputError(errs);

  var P = segs[0].plan.inputs.periodMonths;
  var sum = function (rows, f) { return rows.reduce(function (a, x) { return a + f(x.plan); }, 0); };
  var named = function (rows) { return rows.map(function (x) { return x.name; }); };
  var without = function (rows) { return named(segs.filter(function (x) { return rows.indexOf(x) < 0; })); };
  var target = tidy(sum(segs, function (p) { return p.target; })), wins = sum(segs, function (p) { return p.wins; });
  var fromWins = tidy(sum(segs, function (p) { return p.revenueFromRoundedWins; }));
  var roll = {
    target: target,
    expected: segs.some(function (x) { return x.plan.expected != null; }) ? tidy(sum(segs, function (p) { return p.expected == null ? 0 : p.expected; })) : null,
    remaining: tidy(sum(segs, function (p) { return p.remaining; })),
    wins: wins, revenueFromRoundedWins: fromWins,
    blendedDealSize: wins > 0 ? tidy(fromWins / wins) : null
  };

  // Each stage, added over the segments that use it. Segments may use different stages.
  roll.stages = STAGES.filter(function (st) { return segs.some(function (x) { return x.plan.inputs.chain.indexOf(st.key) >= 0; }); }).map(function (st) {
    var parts = [];
    segs.forEach(function (x) {
      var row = x.plan.stages.filter(function (r) { return r.stage === st.key; })[0];
      if (row) parts.push({ name: x.name, needed: row.needed });
    });
    var needed = parts.reduce(function (a, q) { return a + q.needed; }, 0);
    return { stage: st.key, label: st.label, needed: needed, perMonth: tidy(needed / P), parts: parts,
      missing: named(segs).filter(function (nm) { return !parts.some(function (q) { return q.name === nm; }); }) };
  });

  // Cost and budget, over the segments that give a cost.
  var withCost = segs.filter(function (x) { return x.plan.cost; });
  if (withCost.length) {
    var pc = tidy(sum(withCost, function (p) { return p.cost.planCost; }));
    roll.cost = { planCost: pc, perMonth: tidy(pc / P), segments: named(withCost), missing: without(withCost) };
    if (!roll.cost.missing.length && wins > 0) roll.cost.costPerWin = tidy(pc / wins);
    var withBudget = withCost.filter(function (x) { return x.plan.cost.budget != null; });
    if (withBudget.length === withCost.length) {
      var bd = tidy(sum(withCost, function (p) { return p.cost.budget; }));
      roll.cost.budget = bd; roll.cost.gap = tidy(pc - bd); roll.cost.cover = pc > 0 ? tidy(bd / pc) : null;
      roll.cost.status = bd >= pc ? 'covered' : 'short';
      // The budgets together cover the plans together, yet a segment's own budget falls short: the split is the issue.
      roll.cost.shortSegments = withCost.filter(function (x) { return x.plan.cost.status === 'short'; }).map(function (x) { return { name: x.name, gap: x.plan.cost.gap }; });
      roll.cost.resplit = roll.cost.status === 'covered' && roll.cost.shortSegments.length > 0;
    } else if (withBudget.length) roll.cost.budgetMissing = named(withCost.filter(function (x) { return withBudget.indexOf(x) < 0; }));
  }

  // Sales capacity, over the segments that give a team, against those segments' targets.
  var withCap = segs.filter(function (x) { return x.plan.capacity; });
  if (withCap.length) {
    var cr = tidy(sum(withCap, function (p) { return p.capacity.revenue; })), ag = tidy(sum(withCap, function (p) { return p.target; }));
    // A rep closes in one segment only, so room in one team does not cover another's gap: the gaps are added, not netted.
    var capShort = withCap.filter(function (x) { return x.plan.capacity.status === 'short'; }).map(function (x) { return { name: x.name, gap: x.plan.capacity.gap }; });
    roll.capacity = { revenue: cr, against: ag, status: capShort.length ? 'short' : 'covered', shortSegments: capShort,
      gap: tidy(capShort.reduce(function (a, q) { return a + q.gap; }, 0)), segments: named(withCap), missing: without(withCap) };
  }

  // The most the numbers support: each segment's own figure, added up, when every segment has one.
  var withSup = segs.filter(function (x) { return x.plan.supports; });
  if (withSup.length === segs.length) {
    var sr = tidy(sum(segs, function (p) { return p.supports.revenue; }));
    var parts = segs.map(function (x) { return { name: x.name, revenue: x.plan.supports.revenue, target: x.plan.target, room: tidy(x.plan.supports.revenue - x.plan.target) }; });
    roll.supports = { revenue: sr, share: tidy(sr / target), coversTarget: sr >= target, parts: parts,
      resplit: sr >= target && parts.some(function (q) { return q.room < 0; }) };
  } else if (withSup.length) roll.supportsMissing = without(withSup);

  // Month by month: wins, and spend when every segment gives a cost, by calendar month.
  if (segs.every(function (x) { return x.plan.schedule; })) {
    var first = Math.min.apply(null, segs.map(function (x) { return x.plan.schedule.months[0].month; }));
    var allCost = withCost.length === segs.length, months = [], before = 0;
    for (var m = first; m <= P; m++) {
      var row = { month: m, label: monthLabel(startOk ? cfg.startMonth : null, m), inPeriod: m >= 1, wins: 0 };
      if (allCost) row.spend = 0;
      segs.forEach(function (x) {
        var mm = x.plan.schedule.months.filter(function (q) { return q.month === m; })[0];
        if (!mm) return;
        row.wins += mm.wins;
        if (allCost) row.spend += mm.spend;
      });
      if (allCost) { row.spend = tidy(row.spend); if (!row.inPeriod) before += row.spend; }
      months.push(row);
    }
    roll.byMonth = { months: months };
    if (allCost) roll.byMonth.spendBefore = tidy(before);
  }

  // Verdict: short if any segment is short; plan only if none has a check; otherwise within reach.
  var shortSegs = segs.filter(function (x) { return x.plan.verdict.status === 'short'; });
  var unchecked = segs.filter(function (x) { return x.plan.verdict.status === 'plan only'; });
  roll.verdict = {
    status: shortSegs.length ? 'short' : unchecked.length === segs.length ? 'plan only' : 'within reach',
    segments: segs.length,
    short: shortSegs.map(function (x) {
      var bad = x.plan.verdict.checks.filter(function (c) { return !c.ok; });
      return { name: x.name, checks: bad.map(function (c) { return c.key; }), labels: bad.map(function (c) { return c.label; }) };
    }),
    unchecked: named(unchecked)
  };

  return {
    segmented: true,
    inputs: { periodMonths: P, period: segs[0].plan.inputs.period, currency: segs[0].plan.inputs.currency, startMonth: startOk ? cfg.startMonth : null },
    segments: segs.map(function (x) { return { name: x.name, share: tidy(x.plan.target / target), plan: x.plan }; }),
    rollup: roll
  };
}

// 1.3.0, shared with the AAJ tool so both say it the same way: the roll-up's sentences. A sentence that
// does not apply is null.
function segmentText(r) {
  var k = r.rollup, segs = r.segments, n = segs.length, cur = r.inputs.currency;
  var money = function (v) { return cur + Math.round(v).toLocaleString('en-US'); };
  var pct = function (v) { return (Math.round(v * 1000) / 10).toFixed(1) + '%'; };
  var and = function (xs) { return xs.length < 3 ? xs.join(' and ') : xs.slice(0, -1).join(', ') + ' and ' + xs[xs.length - 1]; };
  var lower = function (x) { return x.charAt(0).toLowerCase() + x.slice(1); };
  var v = k.verdict, t = { supports: null, resplit: null, cost: null, budgetResplit: null, capacity: null, byMonth: null };
  t.head = v.status === 'plan only' ? 'Plan only: no segment has a check. Add to a segment what each stage produces per month now, a cost per stage with a budget, or its sales team, and its plan is tested against them.'
    : v.status === 'short' ? 'Short in ' + v.short.length + ' of ' + n + ' segments.'
      : 'Within reach on these numbers: ' + (v.unchecked.length ? 'every segment with a check passes it. ' + and(v.unchecked) + ' ' + (v.unchecked.length === 1 ? 'has' : 'have') + ' no check.' : 'every segment passes its checks.');
  t.segments = segs.map(function (x) {
    var pv = x.plan.verdict, c = pv.checks.length;
    return { name: x.name, status: pv.status, text: pv.status === 'plan only' ? 'plan only, no check has its inputs.'
      : pv.status === 'within reach' ? 'within reach, ' + (c === 1 ? 'the one check passes' : 'all ' + c + ' checks pass') + '.'
        : 'short on ' + pv.short + ' of ' + c + ' check' + (c === 1 ? '' : 's') + ': ' + and(pv.checks.filter(function (ch) { return !ch.ok; }).map(function (ch) { return lower(ch.label); })) + '.' };
  });
  if (k.supports) {
    var su = k.supports;
    t.supports = su.coversTarget
      ? 'Most these numbers support: about ' + money(su.revenue) + ' across the segments, at or above the ' + money(k.target) + ' total.'
      : 'Most these numbers support: about ' + money(su.revenue) + ' across the segments, ' + pct(su.share) + ' of the ' + money(k.target) + ' total.';
    if (su.resplit) {
      var under = su.parts.filter(function (q) { return q.room < 0; }), over = su.parts.filter(function (q) { return q.room > 0; });
      t.resplit = 'The total is covered, but not segment by segment: ' + and(under.map(function (q) { return q.name + ' supports ' + money(-q.room) + ' less than its target'; })) +
        (over.length ? ', while ' + and(over.map(function (q) { return q.name + ' supports ' + money(q.room) + ' more'; })) : '') +
        '. The split of the target between segments is yours; a segment with room does not lend it to another.';
    }
  } else if (k.supportsMissing) t.supports = 'Most these numbers support: not added up, because ' + and(k.supportsMissing) + ' ' + (k.supportsMissing.length === 1 ? 'has' : 'have') + ' no check. Each other segment\'s figure is in its own plan below.';
  if (k.cost) {
    var c = k.cost;
    t.cost = 'Plan cost: ' + money(c.planCost) + (c.missing.length ? ' for ' + and(c.segments) + '; ' + and(c.missing) + ' ' + (c.missing.length === 1 ? 'gives' : 'give') + ' no cost' : ', ' + money(c.perMonth) + ' a month') +
      (c.costPerWin != null ? ', ' + money(c.costPerWin) + ' a win across the segments' : '') + '.';
    if (c.status) t.cost += ' The budgets add up to ' + money(c.budget) + ': ' + (c.status === 'covered' ? 'they cover the plan costs together.' : money(c.gap) + ' short of the plan costs together, ' + pct(c.cover) + ' of them.');
    else if (c.budgetMissing) t.cost += ' The budgets are not added up, because ' + and(c.budgetMissing) + ' ' + (c.budgetMissing.length === 1 ? 'gives' : 'give') + ' a cost and no budget.';
    if (c.resplit) t.budgetResplit = 'The budgets cover the plans together, but not segment by segment: ' + and(c.shortSegments.map(function (q) { return q.name + ' is ' + money(q.gap) + ' short'; })) +
      '. The split of the budget is yours; moving budget between segments would cover every plan on these numbers.';
  }
  if (k.capacity) {
    var cp = k.capacity, many = cp.segments.length > 1, part = cp.missing.length > 0;
    t.capacity = 'Sales capacity: the team' + (many ? 's' : '') + (part ? ' in ' + and(cp.segments) : '') + ' can close about ' + money(cp.revenue) + ' against ' +
      (part ? (many ? 'those segments\' targets of ' : 'that segment\'s target of ') : 'the ') + money(cp.against) + (part ? '' : ' total') + '.' +
      (cp.status === 'covered' ? (many ? ' Each team covers its own segment.' : ' The team covers its segment.')
        : ' ' + and(cp.shortSegments.map(function (q) { return q.name + ' is ' + money(q.gap) + ' short'; })) + (cp.shortSegments.length > 1 ? ', ' + money(cp.gap) + ' in all' : '') +
          '. A rep closes in one segment only, so room in one team does not cover another\'s gap; the hires each gap takes are in that segment\'s plan.') +
      (part ? ' ' + and(cp.missing) + ' ' + (cp.missing.length === 1 ? 'gives' : 'give') + ' no team.' : '');
  }
  t.totals = 'Each segment is planned on its own numbers, as it would be alone, and its counts round up inside it. The totals add the rounded counts. The total deal size is revenue from whole wins / wins.';
  t.stages = 'A stage counts only the segments that use it' + (k.stages.some(function (st) { return st.missing.length; }) ? ', so a stage some segments skip is not the whole funnel\'s volume at that stage' : '') + '. Per month is the count spread evenly over the period.';
  if (k.byMonth) t.byMonth = 'Each segment places its wins and its spend by its own sales cycle; this adds them by month.' +
    (k.byMonth.spendBefore > 0 ? ' ' + money(k.byMonth.spendBefore) + ' of the ' + money(k.cost.planCost) + ' is spent before the period starts.' : '') + ' What each segment has to create, and when, is in its own plan.';
  return t;
}

function run(cfg) {
  return isObj(cfg) && cfg.segments != null ? runSegments(cfg) : runOne(cfg);
}
/* aaj:core:end */

/* ─────────────────────────── render ─────────────────────────── */
function render(r) {
  if (r.segmented) return renderSegments(r);
  const s = r.inputs, cur = s.currency;
  const money = (v) => cur + Math.round(v).toLocaleString('en-US');
  const count = (v) => Math.round(v).toLocaleString('en-US');
  const one = (v) => (Math.round(v * 10) / 10).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const num = (v) => (Number.isInteger(v) ? count(v) : one(v));
  const pct = (v) => (Math.round(v * 1000) / 10).toFixed(1) + '%';
  const pct2 = (v) => (Math.round(v * 10000) / 100).toFixed(2) + '%';
  const pad = (t, w) => (t + ' '.repeat(w)).slice(0, Math.max(w, t.length));
  const kv = (label, text) => wrap(text, 50).forEach((x, i) => L.push((i ? ' '.repeat(25) : pad('  ' + label, 25)) + x));
  // A figure as wide as its column or wider keeps one space before it, so it never runs into the column on
  // its left: a "-" placeholder followed by a wide amount read as a negative (AAJ engine fuzz, Dec 16, 2026).
  const lpad = (t, w) => (' '.repeat(w) + t).slice(-Math.max(w, t.length + 1));
  const L = [];
  L.push('Revenue-to-pipeline plan');
  L.push('═'.repeat(58));
  L.push(`Period                       ${s.period ? s.period + ', ' : ''}${s.periodMonths} month${s.periodMonths === 1 ? '' : 's'}`);
  L.push(`Revenue target               ${money(r.target)}`);
  if (r.expected != null) L.push(`Expected from open pipeline  ${money(r.expected)} (your figure)`);
  L.push(`New revenue still to win     ${money(r.remaining)}`);
  L.push(`Average deal size            ${money(s.dealSize)}`);
  L.push(`Rates                        ${r.rateSource === 'entered' ? 'as you entered them' : "from last period's counts"}`);
  L.push('');
  L.push('Verdict');
  const v = r.verdict;
  if (v.status === 'plan only') {
    wrap('Plan only: no check has its inputs. Add what each stage produces per month now, a cost per stage with a budget, or your sales capacity, and the plan is tested against them.', 70).forEach((x) => L.push('  ' + x));
  } else {
    const n = v.checks.length;
    L.push('  ' + (v.status === 'within reach'
      ? `Within reach on these numbers: ${n === 1 ? 'the one check passes' : `all ${n} checks pass`}.`
      : `Short on ${v.short} of ${n} check${n === 1 ? '' : 's'}.`));
    v.checks.forEach((ch) => {
      let t;
      if (ch.key === 'pipeline') {
        t = ch.ok ? 'every stage you gave meets its monthly need.'
          : `short. ${r.largestGap.labels.join(' and ')} are furthest short, ${pct(r.largestGap.share)} below the monthly need.`;
      } else if (ch.key === 'budget') {
        t = ch.ok ? `covered. The plan costs ${money(r.cost.planCost)} and the budget is ${money(r.cost.budget)}.`
          : `short by ${money(r.cost.gap)}. The plan costs ${money(r.cost.planCost)} and the budget of ${money(r.cost.budget)} covers ${pct(r.cost.cover)} of it.`;
      } else if (ch.key === 'capacity') {
        const h1 = hireAt(r, 1);
        t = ch.ok ? `covered. The team can close about ${money(r.capacity.revenue)} against the ${money(r.capacity.against)} target.`
          : `short by ${money(r.capacity.gap)}. The team can close about ${money(r.capacity.revenue)} against the ${money(r.capacity.against)} target: ${r.capacity.moreRampedReps} more ramped rep${r.capacity.moreRampedReps === 1 ? '' : 's'} at your quota and attainment` +
            (h1 ? `, or ${h1.hires} new hire${h1.hires === 1 ? '' : 's'} starting ${whenText(s, h1)} at your ramp.` : '.');
      } else {
        t = ch.ok ? `covered. Each win costs ${money(r.cost.costPerWin)} and earns ${money(r.cost.grossProfitPerWin)} of gross profit.`
          : `short. Each win costs ${money(r.cost.costPerWin)} and earns ${money(r.cost.grossProfitPerWin)} of gross profit, so it does not earn back its cost.`;
      }
      wrap(`${ch.label}: ${t}`, 68).forEach((x, i) => L.push((i ? '    ' : '  - ') + x));
    });
  }
  if (r.supports) {
    const su = r.supports, by = { pipeline: 'today\'s pipeline volume', budget: 'the budget', capacity: 'sales capacity' };
    wrap(su.coversTarget
      ? `Most these numbers support: about ${money(su.revenue)}, at or above the ${money(r.target)} target.`
      : `Most these numbers support: about ${money(su.revenue)}, ${pct(su.share)} of the target, set by ${su.limits.map((k) => by[k]).join(' and ')}.`, 70).forEach((x) => L.push('  ' + x));
    if (su.items.length > 1) wrap(su.items.map((x) => (x.key === 'pipeline' ? `pipeline volume ${money(x.revenue)} (${stageOf(x.stage).many} at ${num(x.perMonth)} a month)` : `${x.label.toLowerCase()} ${money(x.revenue)}`)).join(', ').replace(/^./, (c) => c.toUpperCase()) + '.', 66).forEach((x) => L.push('    ' + x));
  }
  if (r.schedule && r.schedule.createdBefore > 0) {
    const sc = r.schedule, st = stageOf(sc.topStage);
    wrap(`Timing: ${count(sc.createdBefore)} of the ${count(sc.topTotal)} ${sc.topTotal === 1 ? st.one : st.many}` +
      (sc.spendBefore > 0 ? `, and ${money(sc.spendBefore)} of the ${money(r.cost.planCost)} plan cost,` : '') +
      ` have to come before the period starts (month by month, below).`, 70).forEach((x) => L.push('  ' + x));
  }
  L.push('');
  L.push(pad('Stage', 15) + lpad('Rate on', 9) + lpad('Exact', 12) + lpad('Needed', 10) + lpad('Per month', 11));
  r.stages.forEach((row) => {
    L.push(pad(row.label, 15) + lpad(row.rateToNext == null ? '-' : pct(row.rateToNext), 9) + lpad(one(row.neededExact), 12) + lpad(count(row.needed), 10) + lpad(one(row.perMonth), 11));
  });
  L.push('');
  L.push('  Rate on is the rate from each stage to the next one listed.');
  L.push('  Counts round up at each stage, from the whole number below it:');
  L.push('  you cannot win 0.4 of a deal. Exact is before rounding.');
  L.push('  Per month is the rounded count spread evenly over the period.');
  if (r.rateSource === 'last period') {
    L.push('');
    L.push('Last period');
    L.push('  ' + r.stages.map((row) => `${row.label} ${count(row.lastCount)}`).join(' > '));
  }
  if (r.gapStages) {
    L.push('');
    L.push('Monthly gap (need per month vs what you produce per month now)');
    r.stages.filter((row) => row.current != null).forEach((row) => {
      L.push('  ' + pad(row.label, 15) + `need ${num(row.perMonth)}, have ${num(row.current)}: ` +
        (row.status === 'short' ? `short ${num(row.gap)} (${pct(row.gapShare)} of need)` : 'covered'));
    });
    L.push(r.largestGap ? `  Largest gap for its size: ${r.largestGap.labels.join(' and ')} (${pct(r.largestGap.share)} short)`
      : '  Every stage you gave meets or beats its monthly need.');
  }
  if (r.leadTime && !r.schedule) {
    L.push('');
    L.push('Lead time');
    wrap(r.leadTime.text, 70).forEach((x) => L.push('  ' + x));
  }
  if (r.schedule) {
    const sc = r.schedule, topSt = stageOf(sc.topStage), mo = (k) => `${k} month${k === 1 ? '' : 's'}`;
    L.push('');
    L.push('Month by month');
    wrap(`A ${s.salesCycleDays}-day cycle is about ${mo(sc.lagMonths)} (${s.salesCycleDays} / (365/12) = ${sc.cycleMonthsExact.toFixed(2)}, rounded to whole months), so the ${topSt.many} created in a month feed the wins ${mo(sc.lagMonths)} later. Wins are spread evenly over the period in whole wins, and each month's wins take their share of the ${topSt.many}. This treats every deal as taking the same ${s.salesCycleDays} days; real cycles vary.`, 70).forEach((x) => L.push('  ' + x));
    const w1 = Math.max(18, ...sc.months.map((mm) => mm.label.length + 2));
    const sp = r.cost != null;
    L.push('  ' + pad('Month', w1) + lpad(`${topSt.label} to create`, 24) + lpad('Wins to close', 15) + (sp ? lpad('Spend', 14) : ''));
    sc.months.forEach((mm) => L.push('  ' + pad(mm.label, w1) + lpad(count(mm.create), 24) + lpad(mm.inPeriod ? count(mm.wins) : '-', 15) + (sp ? lpad(money(mm.spend), 14) : '')));
    if (sp) wrap(`Spend is placed in the month the ${topSt.many} it pays for are created: the plan cost x that month's share of the ${topSt.many}.`, 70).forEach((x) => L.push('  ' + x));
    const lastFed = Math.min(sc.lagMonths, s.periodMonths);
    if (sc.createdBefore > 0) wrap(`${count(sc.createdBefore)} of the ${count(sc.topTotal)} ${sc.topTotal === 1 ? topSt.one : topSt.many} have to be created before the period starts.`, 70).forEach((x) => L.push('  ' + x));
    if (lastFed > 0) wrap(`${cap(topSt.many)} created in the period's last ${lastFed === 1 ? 'month' : mo(lastFed)} feed the next period's wins, which this plan does not count.`, 70).forEach((x) => L.push('  ' + x));
  }
  if (r.cost) {
    const k = r.cost, st = stageOf(k.stage);
    L.push('');
    L.push('Cost and budget');
    L.push(pad(`  Cost per ${st.one}`, 25) + `${money(k.unitCost)} (your figure)`);
    kv('Plan cost', `${money(k.planCost)} for ${count(k.units)} ${k.units === 1 ? st.one : st.many} (${money(k.perMonth)} a month)`);
    if (k.costPerWin != null && k.stage !== 'wins') kv('Cost per win', money(k.costPerWin));
    if (k.budget != null) kv('Budget', `${money(k.budget)}: ` + (k.status === 'covered' ? 'covers the plan' : `${money(k.gap)} short, covers ${pct(k.cover)} of the plan`));
    if (k.paybackMonths != null) kv('Payback', `${one(k.paybackMonths)} months of gross profit per win (the deal size read as annual recurring revenue, at ${pct(s.grossMargin)} gross margin)`);
    if (k.unitStatus) kv('Gross profit per win', `${money(k.grossProfitPerWin)} (one-time deals, ${pct(s.grossMargin)} margin): ` + (k.unitStatus === 'covered' ? 'each win earns back its cost' : 'each win costs more than it earns'));
  }
  if (r.capacity) {
    const c = s.capacity, k = r.capacity, bm = k.byMonth;
    L.push('');
    L.push('Sales capacity');
    kv('Reps', `${count(c.rampedReps)} ramped` + (c.rampingReps ? `, ${count(c.rampingReps)} ramping at ${pct(c.rampingShare)} of a full quota` : '') +
      (bm && bm.hires ? `, ${count(bm.hires)} hire${bm.hires === 1 ? '' : 's'} planned` : '') +
      (bm ? `: ${one(k.repEquivalents)} rep equivalents a month on average` : `: ${num(k.repEquivalents)} rep equivalent${k.repEquivalents === 1 ? '' : 's'}`));
    kv('Per ramped rep', `${money(c.annualQuota)} a year / 12 x ${s.periodMonths} month${s.periodMonths === 1 ? '' : 's'} x ${pct(c.attainment)} attainment = ${money(k.perRampedRep)}`);
    const rt = rampText(c);
    if (rt) kv('Ramp', rt);
    if (c.attritionPerYear != null) kv('Attrition', `${pct(c.attritionPerYear)} a year, so ${pct2(bm.monthlyAttrition)} a month (the monthly share that leaves ${pct(1 - c.attritionPerYear)} of a team after twelve months): about ${one(bm.leaving)} rep${bm.leaving === 1 ? '' : 's'} leave in the period, an expected count`);
    if (c.backfillMonths != null) kv('Backfill', `a seat stays empty ${c.backfillMonths} month${c.backfillMonths === 1 ? '' : 's'}, then its replacement ramps: ` +
      (bm.refills > 0 ? `about ${one(bm.refills)} start in the period` : 'none start in the period') + (bm.refillAfter > 0 ? `, about ${one(bm.refillAfter)} after it` : ''));
    kv('Can close about', `${money(k.revenue)} against the ${money(k.against)} target`);
    kv('Result', (k.status === 'covered' ? 'covered' : `${money(k.gap)} short: ${k.moreRampedReps} more ramped rep${k.moreRampedReps === 1 ? '' : 's'} at that rate` + (k.perAddedRampedRep != null ? ` (each closes about ${money(k.perAddedRampedRep)} after attrition)` : '')));
    if (bm) {
      const hasH = c.hires != null, hasR = bm.refills > 0, hasL = c.attritionPerYear != null;
      const w1 = Math.max(10, ...bm.months.map((mm) => mm.label.length + 2));
      L.push('');
      L.push('  Team by month');
      L.push('  ' + pad('Month', w1) + (hasH ? lpad('Hires', 7) : '') + (hasR ? lpad('Refills', 9) : '') + (hasL ? lpad('Leaving', 9) : '') + lpad('Reps', 8) + lpad('Rep equiv.', 12) + lpad('Can close', 13));
      bm.months.forEach((mm) => L.push('  ' + pad(mm.label, w1) + (hasH ? lpad(count(mm.hires), 7) : '') + (hasR ? lpad(one(mm.refills), 9) : '') + (hasL ? lpad(one(mm.leaving), 9) : '') +
        lpad(one(mm.reps), 8) + lpad(one(mm.repEquivalents), 12) + lpad(money(mm.revenue), 13)));
      wrap('Each month, every rep carries their share of a full quota (a ramping or new rep less), then the team loses that month\'s attrition. Leavers and refills are expected counts, not whole people.', 70).forEach((x) => L.push('  ' + x));
    }
    if (k.hireBy) {
      L.push('');
      L.push('  To close the gap with new hires, on top of the team above');
      const w2 = Math.max(18, ...k.hireBy.map((h) => h.label.length + 2));
      L.push('  ' + pad('Starting', w2) + lpad('Each closes', 13) + lpad('Hires needed', 14));
      k.hireBy.forEach((h) => L.push('  ' + pad(h.label, w2) + lpad(money(h.eachCloses), 13) + lpad(count(h.hires), 14)));
      wrap('Each closes is what one more hire starting that month brings in this period at your ramp' + (c.attritionPerYear != null ? ', attrition' + (c.backfillMonths != null ? ' and backfill' : '') : '') + '. A hire before the period is counted from the first month of the period.', 70).forEach((x) => L.push('  ' + x));
    }
    wrap('Capacity is compared with the whole target, because reps close the deals already open too.' + (k.hireBy ? '' : ' A rep hired now ramps first, so closing the gap takes more hires than the ramped count.'), 70).forEach((x) => L.push('  ' + x));
  }
  if (r.levers && r.levers.length) {
    const topSt = stageOf(r.stages[0].stage);
    L.push('');
    L.push(`If one rate were ${Math.round(LEVER_STEP * 100)} points higher (AAJ's step, not a benchmark)`);
    r.levers.forEach((lv) => {
      const name = `${stageOf(lv.from).label} to ${stageOf(lv.to).many}`;
      let t = `${name} ${pct(lv.rate)} to ${pct(lv.newRate)}${lv.atMost ? ' (at most 100%)' : ''}: ${count(lv.top)} ${lv.top === 1 ? topSt.one : topSt.many}, ${count(lv.fewer)} fewer`;
      if (lv.saving > 0) t += `; plan cost ${money(lv.planCost)}, ${money(lv.saving)} less`;
      wrap(t, 70).forEach((x, i) => L.push((i ? '    ' : '  ') + x));
    });
  }
  const notes = r.notes;
  if (notes.length) {
    L.push('');
    L.push('Notes');
    notes.forEach((n) => wrap(n, 70).forEach((x, i) => L.push((i ? '    ' : '  - ') + x)));
  }
  return L.join('\n');
}
// 1.3.0: the plan by segment. The roll-up first, then each segment's own plan in full.
function renderSegments(r) {
  const s = r.inputs, k = r.rollup, cur = s.currency, segs = r.segments, n = segs.length;
  const money = (v) => cur + Math.round(v).toLocaleString('en-US');
  const count = (v) => Math.round(v).toLocaleString('en-US');
  const one = (v) => (Math.round(v * 10) / 10).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const pct = (v) => (Math.round(v * 1000) / 10).toFixed(1) + '%';
  const pad = (t, w) => (t + ' '.repeat(w)).slice(0, Math.max(w, t.length));
  const lpad = (t, w) => (' '.repeat(w) + t).slice(-Math.max(w, t.length + 1));
  const para = (t, indent) => wrap(t, 70 - (indent || 2)).forEach((x) => L.push(' '.repeat(indent || 2) + x));
  const L = [];
  L.push('Revenue-to-pipeline plan by segment');
  L.push('═'.repeat(58));
  L.push(`Period                       ${s.period ? s.period + ', ' : ''}${s.periodMonths} month${s.periodMonths === 1 ? '' : 's'}`);
  wrap(`${n}: ${segs.map((x) => x.name).join(', ')}`, 40).forEach((x, i) => L.push((i ? ' '.repeat(29) : 'Segments                     ') + x));
  L.push(`Revenue target               ${money(k.target)} (the segments' targets added up)`);
  if (k.expected != null) L.push(`Expected from open pipeline  ${money(k.expected)} (your figures)`);
  L.push(`New revenue still to win     ${money(k.remaining)}`);
  L.push(`Wins needed                  ${count(k.wins)}` + (k.blendedDealSize != null ? ` (${money(k.blendedDealSize)} a win across the segments)` : ''));
  L.push('');
  const T = segmentText(r);
  L.push('Verdict');
  para(T.head);
  if (k.verdict.status !== 'plan only') T.segments.forEach((x) => wrap(`${x.name}: ${x.text}`, 66).forEach((y, i) => L.push((i ? '    ' : '  - ') + y)));
  if (T.supports) para(T.supports);
  if (T.resplit) para(T.resplit, 4);
  L.push('');

  // By segment: the plan's size, then cost and capacity for the segments that give them.
  const w0 = Math.max(9, ...segs.map((x) => x.name.length)) + 2;
  L.push('By segment');
  L.push('  ' + pad('Segment', w0) + lpad('Target', 14) + lpad('Share', 8) + lpad('Still to win', 14) + lpad('Deal size', 12) + lpad('Wins', 7));
  segs.forEach((x) => L.push('  ' + pad(x.name, w0) + lpad(money(x.plan.target), 14) + lpad(pct(x.share), 8) + lpad(money(x.plan.remaining), 14) + lpad(money(x.plan.inputs.dealSize), 12) + lpad(count(x.plan.wins), 7)));
  L.push('  ' + pad('Total', w0) + lpad(money(k.target), 14) + lpad(pct(1), 8) + lpad(money(k.remaining), 14) + lpad(k.blendedDealSize != null ? money(k.blendedDealSize) : '-', 12) + lpad(count(k.wins), 7));
  para(T.totals);
  if (k.cost || k.capacity) {
    const hasBudget = segs.some((x) => x.plan.cost && x.plan.cost.budget != null), hasSup = segs.some((x) => x.plan.supports);
    L.push('');
    L.push('  ' + pad('Segment', w0) + (k.cost ? lpad('Plan cost', 14) : '') + (hasBudget ? lpad('Budget', 14) : '') + (k.capacity ? lpad('Can close', 14) : '') + (hasSup ? lpad('Supports', 14) : ''));
    segs.forEach((x) => {
      const p = x.plan;
      L.push('  ' + pad(x.name, w0) + (k.cost ? lpad(p.cost ? money(p.cost.planCost) : '-', 14) : '') + (hasBudget ? lpad(p.cost && p.cost.budget != null ? money(p.cost.budget) : '-', 14) : '') +
        (k.capacity ? lpad(p.capacity ? money(p.capacity.revenue) : '-', 14) : '') + (hasSup ? lpad(p.supports ? money(p.supports.revenue) : '-', 14) : ''));
    });
    L.push('  ' + pad('Total', w0) + (k.cost ? lpad(money(k.cost.planCost), 14) : '') + (hasBudget ? lpad(k.cost.budget != null ? money(k.cost.budget) : '-', 14) : '') +
      (k.capacity ? lpad(money(k.capacity.revenue), 14) : '') + (hasSup ? lpad(k.supports ? money(k.supports.revenue) : '-', 14) : ''));
    if (T.cost) para(T.cost);
    if (T.budgetResplit) para(T.budgetResplit, 4);
    if (T.capacity) para(T.capacity);
  }

  L.push('');
  L.push('Stages, all segments');
  const sw = Math.max(15, ...k.stages.map((st) => st.label.length + 2));
  L.push('  ' + pad('Stage', sw) + lpad('Needed', 10) + lpad('Per month', 11) + '  By segment');
  k.stages.forEach((st) => {
    const by = wrap(st.parts.map((q) => `${q.name} ${count(q.needed)}`).join(', '), Math.max(24, 66 - sw - 23));
    by.forEach((y, i) => L.push(i ? ' '.repeat(sw + 25) + y : '  ' + pad(st.label, sw) + lpad(count(st.needed), 10) + lpad(one(st.perMonth), 11) + '  ' + y));
  });
  para(T.stages);

  if (k.byMonth) {
    const bm = k.byMonth, sp = bm.spendBefore != null;
    const w1 = Math.max(18, ...bm.months.map((mm) => mm.label.length + 2));
    L.push('');
    L.push('Month by month, all segments');
    L.push('  ' + pad('Month', w1) + lpad('Wins to close', 15) + (sp ? lpad('Spend', 14) : ''));
    bm.months.forEach((mm) => L.push('  ' + pad(mm.label, w1) + lpad(mm.inPeriod ? count(mm.wins) : '-', 15) + (sp ? lpad(money(mm.spend), 14) : '')));
    para(T.byMonth);
  }

  segs.forEach((x, i) => {
    L.push('');
    L.push('─'.repeat(58));
    L.push(`Segment ${i + 1} of ${n}: ${x.name}`);
    L.push('');
    L.push(render(x.plan));
  });
  return L.join('\n');
}
function wrap(text, w) {
  const out = []; let line = '';
  text.split(' ').forEach((word) => {
    if (line && (line + ' ' + word).length > w) { out.push(line); line = word; }
    else line = line ? line + ' ' + word : word;
  });
  if (line) out.push(line);
  return out;
}

/* ─────────────────────────── cli ─────────────────────────── */
// Example Co. is fictional; every number here is invented for the demo.
const DEMO = {
  period: 'Q1 2027', target: 600000, dealSize: 25000, periodMonths: 3, expected: 120000,
  last: { leads: 2400, mqls: 840, sqls: 300, opps: 120, wins: 30 },
  salesCycleDays: 75, startMonth: '2027-01',
  current: { leads: 450, mqls: 160, sqls: 70, opps: 20 },
  costPer: { leads: 120 }, budget: 150000, grossMargin: 0.8, recurring: true,
  capacity: { rampedReps: 4, rampingReps: 2, rampingShare: 0.5, annualQuota: 600000, attainment: 0.7,
    hires: [1, 0, 0], rampMonths: 3, attritionPerYear: 0.2, backfillMonths: 2 },
};

function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log(require('fs').readFileSync(__filename, 'utf8').split('*/')[0].replace(/^#!.*\n/, '').replace(/^\/\*/, ''));
    return;
  }
  let cfg;
  if (argv.length === 0 || argv.includes('--demo')) {
    cfg = DEMO;
    console.log('(no config, so a demo: Example Co., a fictional company, with invented numbers)\n');
  } else {
    try { cfg = JSON.parse(argv[0]); }
    catch (e) { console.error('error: Invalid JSON. Run --help for the schema.\n       ' + e.message); process.exit(1); }
    strictShapes(cfg, shapeRules());
  }
  try { console.log(render(run(cfg))); }
  catch (e) {
    if (!e.isInputError) throw e;
    e.errors.forEach((x) => console.error('error: ' + x.message));
    if (e.hint) console.error('       ' + e.hint);
    console.error('\nRun --help for the schema, or --demo for a worked example.');
    process.exit(1);
  }
}

// Strict shapes (AAJ engine audit, Dec 11, 2026). Before the engine reads its input, the input must be
// an object, and every list, object, number and piece of text named in shapeRules() is checked: a list
// is a list, an item in a list is never null, an object is never a list, and text is text. Anything else
// is refused by name, never crashed on or printed as [object Object]. A field left out, null or ""
// keeps its documented meaning: it is read as left out. "list[]" is each item of a list, counted
// from 1 in a refusal; "*" is each key of an object. An engine that reports its own errors passes fail.
function shapeRules() {
  return [
    ['period', 'text'],
    ['segments', 'list'],
    ['segments[].name', 'text'],
    ['segments[].capacity.hires', 'list'],
    ['segments[].capacity.hires[]', 'number'],
    ['segments[].capacity.rampProfile', 'list'],
    ['segments[].capacity.rampProfile[]', 'number'],
    ['capacity.hires', 'list'],
    ['capacity.hires[]', 'number'],
    ['capacity.rampProfile', 'list'],
    ['capacity.rampProfile[]', 'number']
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

if (require.main === module) main();

module.exports = { run, render, normalise, rampText, whenText, segmentText, STAGES, RATE_KEYS, MIN_SEGMENTS, MAX_SEGMENTS, MAX_SEGMENT_NAME };
