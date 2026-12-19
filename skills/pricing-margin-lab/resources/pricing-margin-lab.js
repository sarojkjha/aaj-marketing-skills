#!/usr/bin/env node
/*
 * AAJ Pricing and AI Margin Lab: engine
 * Part of the "pricing-margin-lab" Agent Skill.
 *
 * Puts the two sides of a price on one line. Buyers set a ceiling: the range of
 * prices they accept, read from a pricing survey. The cost to serve sets a floor:
 * the price that breaks even and the price that meets your target margin, at
 * normal usage and when usage spikes. Where the two overlap is the room. The
 * engine says whether there is room, where your price sits, what each price in
 * play earns, and the first thing to fix. The free browser tool
 * (aajconsult.com/tools/pricing-margin-lab) runs this same code.
 *
 * It takes results, not raw data. Run the "willingness-to-pay" engine on your
 * survey for the buyers' side, and the "ai-inference-pricing" engine on your
 * costs for the cost side (its "perUnit" block), then pass those figures here.
 *
 * Usage
 *   node pricing-margin-lab.js                    # demo: Example Co., a fictional company, invented figures
 *   node pricing-margin-lab.js '<json-config>'    # your own figures (see below)
 *   node pricing-margin-lab.js --json '<json>'    # the result as JSON
 *   node pricing-margin-lab.js --help
 *   One input a run: the demo or one JSON argument.
 *
 * Config (JSON). Every price and cost is in one currency and for the same unit and period:
 * one seat a month, or one account a month.
 *
 *   {
 *     "product": "Example Co. Team plan",   // optional label, one line
 *     "unit": "seat a month",               // optional: what one price buys
 *     "currency": "$",                      // optional: a symbol or a code such as EUR, up to 4 characters;
 *                                           //   "" prints amounts with no symbol (default $)
 *     "price": 49,                          // your price today, or the one you propose
 *     "candidates": [39, 59, 79],           // optional: up to 6 other prices to read
 *
 *     "buyers": {                           // from the willingness-to-pay result
 *       "source": "survey",                 // "survey" (read from answers) or "estimate" (typed in)
 *       "respondents": 115,                 // optional: answers the range was read from
 *       "low": 35.63,                       // bottom of the acceptable range (point of marginal cheapness)
 *       "high": 81.47,                      // top of the range (point of marginal expensiveness)
 *       "lowInterval": [33.75, 37.59],      // optional: 90% intervals for the two ends
 *       "highInterval": [75.67, 85.46],
 *       "optimal": 53.33,                   // optional: optimal price point
 *       "indifferent": 53.23,               // optional: indifference price point
 *       "revenueBest": {                    // optional: the ladder price that earns the most revenue
 *         "price": 59, "low": 49, "high": 59, "settled": false }   // the prices in play, and whether it is settled
 *     },
 *
 *     "cost": {                             // from the ai-inference-pricing result, its "perUnit" block
 *       "costToServe": 5.91,                // one unit at normal usage: inference, hosting and the free tier carried
 *       "usageRevenue": 0,                  // optional: usage billed to one unit beyond the plan (default 0)
 *       "feeShare": 0.07,                   // support and payment fees, as a share of revenue
 *       "targetMargin": 0.7,                // the all-in margin you aim for
 *       "spike": {                          // optional: the same unit when usage spikes
 *         "multiplier": 2.5, "costToServe": 11.76, "usageRevenue": 5.25 }
 *     }
 *   }
 *
 * Strict inputs
 *   Unknown fields, a non-number where a number belongs, a range whose bottom is not below
 *   its top, an interval whose ends are out of order, a candidate given twice or equal to
 *   your price, a fee share of 100% or more: each stops with an error naming the field.
 *   "source" is required, so a guessed range is never read as a measured one.
 *
 * Limits
 *   Prices from 0.001 to 1,000,000,000, and costs of 0 or from 0.000001. Up to 6 candidates. A spike
 *   multiplier from 1 to 100.
 *   A label is one line of up to 80 characters.
 *
 * Method
 *   For one unit at a price p, with usage billed o, cost to serve c and fee share q:
 *     all-in   = (p + o) x (1 - q) - c
 *     margin   = all-in / (p + o)
 *   so the cost floor is
 *     break-even price   = c / (1 - q) - o
 *     target price       = c / (1 - q - target) - o
 *     spike break-even   = the break-even price with the spike's cost to serve and usage billed
 *   The ai-inference-pricing engine returns the same break-even and target prices for the same plan.
 *   The room runs from the higher of the bottom of buyers' range and the target price, up to the
 *   top of buyers' range. When the target price is above the top of the range, there is no room.
 *   The highest cost to serve that still meets the target at the top of the range:
 *     cost ceiling = (top of range + o) x (1 - q - target)
 *
 * Tool rules (AAJ's choices, not benchmarks)
 *   The verdict is AAJ's view. "In the room": your price sits in the room, still makes money at the
 *   spike, the range was measured, and the target price is clear of the 90% interval on the top of
 *   the range. "Room, with checks": there is room, but one of those does not hold. "No room yet":
 *   no price buyers accept meets the target. The fixes come in a fixed order: cost before price,
 *   price before perception, measurement last. The first one is the first thing to fix.
 *
 * What it leaves out, on purpose
 *   It does not run the survey or the cost model: it reads their results. It holds usage as it
 *   is, though a new price can change how much people use. It reads one price for one unit: it
 *   cannot choose your value metric, your tiers or which price in the room earns the most.
 *
 * Sources
 *   Van Westendorp   P. van Westendorp, "NSS Price Sensitivity Meter (PSM): A new approach to
 *                    study consumer perception of prices", ESOMAR Congress, 1976
 *   Gabor-Granger    A. Gabor and C. W. J. Granger, "Price as an Indicator of Quality: Report
 *                    on an Enquiry", Economica, 1966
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

var MIN_PRICE = 0.001, MAX_PRICE = 1e9, MAX_CANDIDATES = 6, MAX_SPIKE = 100, LABEL_MAX = 80;
var FIELDS = ["product", "unit", "currency", "price", "candidates", "buyers", "cost"];
var BUYER_FIELDS = ["source", "respondents", "low", "high", "lowInterval", "highInterval", "optimal", "indifferent", "revenueBest"];
var BEST_FIELDS = ["price", "low", "high", "settled"];
var COST_FIELDS = ["costToServe", "usageRevenue", "feeShare", "targetMargin", "spike"];
var SPIKE_FIELDS = ["multiplier", "costToServe", "usageRevenue"];
var LEVELS = { clear: "In the room", check: "Room, with checks", fix: "No room yet" };
var READING = { loses: "Loses money", under: "Under target", meets: "Meets target" };
var POINT = { breakEven: "Break-even", target: "Your target", spikeBreakEven: "Break-even at the spike", low: "Bottom of buyers' range",
  optimal: "Optimal price point", indifferent: "Indifference price point", revenueBest: "Most revenue on the ladder", high: "Top of buyers' range",
  price: "Your price", candidate: "Candidate" };
var ORDER = ["breakEven", "spikeBreakEven", "target", "low", "optimal", "indifferent", "revenueBest", "price", "candidate", "high"];
// Which engine fixes what: the page maps these to its own tools.
var SKILL = { cost: "ai-inference-pricing", buyers: "willingness-to-pay" };

function inputError(msg, hint) { var e = new Error(msg); e.hint = hint; e.isInputError = true; return e; }
function isNum(v) { return typeof v === "number" && isFinite(v); }
function quote(v, n) {
  var s = JSON.stringify(v);
  s = String(s === undefined ? v : s).replace(/[\u0000-\u001f\u007f]+/g, " ");
  return s.length > (n || 40) ? s.slice(0, n || 40) + "..." : s;
}
function shown(v, n) { var s = String(v).replace(/[\u0000-\u001f\u007f]+/g, " "); return s.length > (n || 40) ? s.slice(0, n || 40) + "..." : s; }
function group(v) { return Number(v).toLocaleString("en-US", { maximumFractionDigits: 8 }); }
// Derived amounts are kept to ten significant digits, so a price of 0.001 keeps its precision and the
// same inputs always print the same figures. Anything under a millionth is 0: no price here is that small.
function r6(v) { return Math.abs(v) < 1e-6 ? 0 : Number(v.toPrecision(10)); }
// A margin to six decimal places: a ten-thousandth of a percentage point.
function share6(v) { var r = Math.round(v * 1e6) / 1e6; return r === 0 ? 0 : r; }
// A price as text: two decimals unless it is whole, and up to five to show a price under 1.
function number(v) {
  var a = Math.abs(v);
  if (a !== 0 && a < 1) return String(Number(a.toFixed(Math.min(5, Math.ceil(-Math.log(a) / Math.LN10) + 2))));
  var r = Math.round(a * 100) / 100;
  return r.toLocaleString("en-US", { minimumFractionDigits: r !== Math.floor(r) ? 2 : 0, maximumFractionDigits: 2 });
}
function moneyIn(currency) {
  var code = /^[A-Za-z]+$/.test(currency);
  return function (v) { return (v < 0 ? "\u2212" : "") + (code ? currency + " " : currency) + number(v); };
}
// A share as text, to one decimal place unless it is whole: 69.4% stays 69.4%, 70% stays 70%.
function pct(v) { var r = Math.round(v * 1000) / 10; return (r < 0 ? "\u2212" : "") + Math.abs(r).toLocaleString("en-US", { maximumFractionDigits: 1 }) + "%"; }
function times(k) { return Number(k.toFixed(2)) + "x"; }

function onlyFields(obj, allowed, where) {
  Object.keys(obj).forEach(function (k) {
    if (allowed.indexOf(k) < 0) throw inputError('Unknown field "' + shown(k, 60) + '"' + (where ? " in " + where : "") + ".", "Allowed: " + allowed.join(", ") + ".");
  });
}
function objectAt(v, name, hint) {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw inputError(name + " must be an object.", hint);
  return v;
}
function label(cfg, k) {
  var v = cfg[k];
  if (v === undefined || v === null) return null;
  if (typeof v !== "string" || !v.trim()) throw inputError('"' + k + '" must be text (got ' + quote(v) + ").");
  if (/[\r\n\u0000-\u001f\u007f]/.test(v)) throw inputError('"' + k + '" must be one line.');
  if (v.trim().length > LABEL_MAX) throw inputError('"' + k + '" is ' + v.trim().length + " characters; keep it to " + LABEL_MAX + ".");
  return v.trim();
}
function price(v, name, hint) {
  if (!isNum(v)) throw inputError(name + " must be a number (got " + quote(v) + ").", hint);
  if (v <= 0) throw inputError(name + " must be above 0 (got " + quote(v) + ").", hint);
  if (v < MIN_PRICE) throw inputError(name + " is under " + MIN_PRICE + ", the smallest price this engine reads (got " + quote(v) + ").", "Price a larger unit: 1,000 tasks in place of one task.");
  if (v > MAX_PRICE) throw inputError(name + " is above " + group(MAX_PRICE) + ", the largest price this engine reads (got " + quote(v) + ").", hint);
  return v;
}
function amount(v, name, hint) {
  if (!isNum(v)) throw inputError(name + " must be a number (got " + quote(v) + ").", hint);
  if (v < 0) throw inputError(name + " must be 0 or more (got " + quote(v) + ").", hint);
  if (v > 0 && v < 1e-6) throw inputError(name + " is under 0.000001, the smallest amount this engine reads (got " + quote(v) + ").", "Give 0, or price a larger unit: 1,000 tasks in place of one task.");
  if (v > MAX_PRICE) throw inputError(name + " is above " + group(MAX_PRICE) + ", the largest amount this engine reads (got " + quote(v) + ").", hint);
  return v;
}
function share(v, name, hint) {
  if (!isNum(v)) throw inputError(name + " must be a number (got " + quote(v) + ").", hint);
  if (v < 0 || v >= 1) throw inputError(name + " must be at least 0 and below 1, as a fraction: 0.07 means 7% (got " + quote(v) + ").", hint);
  if (v > 0 && v < 1e-6) throw inputError(name + " is under 0.000001, the smallest share this engine reads (got " + quote(v) + ").", "Give 0 for none.");
  return v;
}
function interval(v, name) {
  if (v === undefined || v === null) return null;
  if (!Array.isArray(v) || v.length !== 2) throw inputError(name + " must be two prices, the low and the high end (got " + quote(v) + ").");
  var lo = price(v[0], name + "[0]"), hi = price(v[1], name + "[1]");
  if (lo > hi) throw inputError(name + " runs from " + group(lo) + " down to " + group(hi) + ": give the low end first.");
  return { lo: lo, hi: hi };
}

function normalise(cfg) {
  if (!cfg || typeof cfg !== "object" || Array.isArray(cfg)) throw inputError("The config must be a JSON object.", 'Give "price", "buyers" and "cost". See --help.');
  onlyFields(cfg, FIELDS, "");
  var out = { product: label(cfg, "product"), unit: label(cfg, "unit"), currency: "$", price: null, candidates: [], buyers: null, cost: null };
  if (cfg.currency !== undefined && cfg.currency !== null) {
    if (typeof cfg.currency !== "string" || !/^[^\s0-9<>&"'\\\u0000-\u001f\u007f]{0,4}$/.test(cfg.currency)) throw inputError('"currency" must be a symbol such as $ or a code such as EUR: up to 4 characters, with no digits, spaces or markup (got ' + quote(cfg.currency) + ").");
    out.currency = cfg.currency;
  }
  if (cfg.price === undefined || cfg.price === null) throw inputError('"price" is missing.', "Your price today, or the one you propose, for one unit.");
  out.price = price(cfg.price, '"price"', "Your price today, or the one you propose, for one unit.");
  if (cfg.candidates !== undefined && cfg.candidates !== null) {
    if (!Array.isArray(cfg.candidates)) throw inputError('"candidates" must be a list of prices.', "For example [39, 59, 79].");
    if (cfg.candidates.length > MAX_CANDIDATES) throw inputError('"candidates" has ' + cfg.candidates.length + " prices; this engine reads up to " + MAX_CANDIDATES + ".");
    cfg.candidates.forEach(function (v, i) {
      var c = price(v, '"candidates[' + i + ']"');
      if (c === out.price) throw inputError('"candidates[' + i + ']" is your price, ' + group(c) + ".", "List only the other prices you want to read.");
      if (out.candidates.indexOf(c) >= 0) throw inputError('"candidates" has ' + group(c) + " twice.");
      out.candidates.push(c);
    });
  }

  if (cfg.buyers === undefined || cfg.buyers === null) throw inputError('"buyers" is missing.', "The range buyers accept, from the willingness-to-pay result, or your estimate of it.");
  var b = objectAt(cfg.buyers, '"buyers"', 'Give "source", "low" and "high".');
  onlyFields(b, BUYER_FIELDS, '"buyers"');
  if (b.source === undefined || b.source === null) throw inputError('"buyers.source" is missing.', '"survey" when the range was read from answers; "estimate" when you typed it in.');
  if (b.source !== "survey" && b.source !== "estimate") throw inputError('"buyers.source" must be "survey" or "estimate" (got ' + quote(b.source) + ").", '"survey" when the range was read from answers; "estimate" when you typed it in.');
  var bo = { source: b.source, respondents: null, low: null, high: null, lowInterval: null, highInterval: null, optimal: null, indifferent: null, revenueBest: null };
  if (b.respondents !== undefined && b.respondents !== null) {
    if (b.source !== "survey") throw inputError('"buyers.respondents" goes with a survey; this range is an estimate.', 'Set "source" to "survey", or leave "respondents" out.');
    if (!isNum(b.respondents) || b.respondents < 1 || b.respondents !== Math.floor(b.respondents) || b.respondents > 1e7) throw inputError('"buyers.respondents" must be a whole number from 1 (got ' + quote(b.respondents) + ").");
    bo.respondents = b.respondents;
  }
  if (b.low === undefined || b.low === null) throw inputError('"buyers.low" is missing.', "The bottom of the range buyers accept: the point of marginal cheapness.");
  if (b.high === undefined || b.high === null) throw inputError('"buyers.high" is missing.', "The top of the range buyers accept: the point of marginal expensiveness.");
  bo.low = price(b.low, '"buyers.low"'); bo.high = price(b.high, '"buyers.high"');
  if (bo.low >= bo.high) throw inputError('"buyers.low" (' + group(bo.low) + ') must be below "buyers.high" (' + group(bo.high) + ").", "A survey with no range above its bottom gives no room to read.");
  if ((b.lowInterval !== undefined || b.highInterval !== undefined) && b.source !== "survey") throw inputError("Intervals go with a survey; this range is an estimate.", 'Set "source" to "survey", or leave the intervals out.');
  bo.lowInterval = interval(b.lowInterval, '"buyers.lowInterval"'); bo.highInterval = interval(b.highInterval, '"buyers.highInterval"');
  if (b.optimal !== undefined && b.optimal !== null) bo.optimal = price(b.optimal, '"buyers.optimal"');
  if (b.indifferent !== undefined && b.indifferent !== null) bo.indifferent = price(b.indifferent, '"buyers.indifferent"');
  if (b.revenueBest !== undefined && b.revenueBest !== null) {
    var g = objectAt(b.revenueBest, '"buyers.revenueBest"', 'Give "price", and "low", "high" and "settled" from the ladder result.');
    onlyFields(g, BEST_FIELDS, '"buyers.revenueBest"');
    if (g.price === undefined || g.price === null) throw inputError('"buyers.revenueBest.price" is missing.');
    var rb = { price: price(g.price, '"buyers.revenueBest.price"'), low: null, high: null, settled: null };
    if ((g.low === undefined || g.low === null) !== (g.high === undefined || g.high === null)) throw inputError('Give "buyers.revenueBest.low" and "high" together: the prices in play.');
    if (g.low !== undefined && g.low !== null) {
      rb.low = price(g.low, '"buyers.revenueBest.low"'); rb.high = price(g.high, '"buyers.revenueBest.high"');
      if (rb.low > rb.high) throw inputError('"buyers.revenueBest.low" must not be above "high".');
    }
    if (g.settled !== undefined && g.settled !== null) {
      if (typeof g.settled !== "boolean") throw inputError('"buyers.revenueBest.settled" must be true or false (got ' + quote(g.settled) + ").");
      rb.settled = g.settled;
    }
    bo.revenueBest = rb;
  }
  out.buyers = bo;

  if (cfg.cost === undefined || cfg.cost === null) throw inputError('"cost" is missing.', 'The cost to serve one unit, from the ai-inference-pricing result ("perUnit").');
  var c = objectAt(cfg.cost, '"cost"', 'Give "costToServe", "feeShare" and "targetMargin".');
  onlyFields(c, COST_FIELDS, '"cost"');
  ["costToServe", "feeShare", "targetMargin"].forEach(function (k) { if (c[k] === undefined || c[k] === null) throw inputError('"cost.' + k + '" is missing.', 'Copy it from the "perUnit" block of the ai-inference-pricing result.'); });
  var co = { costToServe: amount(c.costToServe, '"cost.costToServe"', "What one unit costs to serve at normal usage: inference, hosting and the free tier carried."),
    usageRevenue: c.usageRevenue === undefined || c.usageRevenue === null ? 0 : amount(c.usageRevenue, '"cost.usageRevenue"', "Usage billed to one unit beyond the plan; 0 when none."),
    feeShare: share(c.feeShare, '"cost.feeShare"', "Support and payment fees as a share of revenue."),
    targetMargin: share(c.targetMargin, '"cost.targetMargin"', "The all-in margin you aim for."), spike: null };
  if (c.spike !== undefined && c.spike !== null) {
    var s = objectAt(c.spike, '"cost.spike"', 'Give "multiplier" and "costToServe".');
    onlyFields(s, SPIKE_FIELDS, '"cost.spike"');
    if (s.multiplier === undefined || s.multiplier === null) throw inputError('"cost.spike.multiplier" is missing.', "How many times normal usage the spike is, as in the ai-inference-pricing result.");
    if (!isNum(s.multiplier) || s.multiplier < 1 || s.multiplier > MAX_SPIKE) throw inputError('"cost.spike.multiplier" must be a number from 1 to ' + MAX_SPIKE + " (got " + quote(s.multiplier) + ").");
    if (s.costToServe === undefined || s.costToServe === null) throw inputError('"cost.spike.costToServe" is missing.', "What one unit costs to serve at the spike.");
    co.spike = { multiplier: s.multiplier, costToServe: amount(s.costToServe, '"cost.spike.costToServe"'),
      usageRevenue: s.usageRevenue === undefined || s.usageRevenue === null ? 0 : amount(s.usageRevenue, '"cost.spike.usageRevenue"') };
  }
  out.cost = co;
  return out;
}

// One unit at price p, on one side of the cost (normal usage, or the spike).
function at(side, q, target, p) {
  var rev = p + side.usageRevenue, raw = rev * (1 - q) - side.costToServe, margin = rev > 0 ? share6(raw / rev) : null;
  // A price that sits on a floor reads as meeting it: the floor itself was worked out to ten digits.
  var loses = raw < -1e-9 * Math.max(1, rev);
  return { allIn: loses || Math.abs(raw) > 1e-9 * Math.max(1, rev) ? r6(raw) : 0, margin: margin, reading: loses ? "loses" : margin !== null && margin >= target - 1e-6 ? "meets" : "under" };
}
// The price at which one unit keeps a given margin: c / (1 - q - margin) - o. Zero or less means usage billed covers it.
function floorAt(side, q, margin) {
  var room = 1 - q - margin;
  if (room <= 1e-12) return { reachable: false, price: null, coveredByUsage: false };
  var p = side.costToServe / room - side.usageRevenue;
  var at0 = r6(Math.max(0, p));
  return { reachable: true, price: at0, coveredByUsage: at0 === 0 };
}
function where(b, p) { return p < b.low ? "below" : p > b.high ? "above" : "inside"; }

function run(cfg) {
  var n = normalise(cfg), b = n.buyers, c = n.cost, q = c.feeShare, m = c.targetMargin, money = moneyIn(n.currency);
  var normal = { costToServe: c.costToServe, usageRevenue: c.usageRevenue }, spike = c.spike;
  var unit = n.unit ? "one " + n.unit.replace(/^(?:per|a|an|one)\s+/i, "") : "one unit";
  var floors = { breakEven: floorAt(normal, q, 0), target: floorAt(normal, q, m), spikeBreakEven: spike ? floorAt(spike, q, 0) : null };

  // ---- the room: where buyers' range and the target overlap
  var room = { exists: false, low: null, high: null, why: null, spike: null };
  if (!floors.target.reachable) room.why = "unreachable";
  else {
    var lo = Math.max(b.low, floors.target.price);
    if (lo <= b.high) { room.exists = true; room.low = r6(lo); room.high = b.high; }
    else room.why = floors.breakEven.price > b.high ? "cost" : "target";
  }
  if (room.exists && spike) {
    var sl = Math.max(room.low, floors.spikeBreakEven.price);
    room.spike = sl <= room.high ? { exists: true, low: r6(sl), high: room.high } : { exists: false, low: null, high: null };
  }
  function inRoom(p) { return room.exists && p >= room.low - 1e-9 && p <= room.high + 1e-9; }
  function read(p) { return { normal: at(normal, q, m, p), spike: spike ? at(spike, q, 0, p) : null, buyers: where(b, p), inRoom: inRoom(p) }; }

  // ---- every price in play, lowest first
  var rows = [];
  function add(id, p) { if (p === null || p === undefined || !(p > 0)) return; var x = read(p); x.id = id; x.label = POINT[id]; x.price = p; rows.push(x); }
  add("breakEven", floors.breakEven.price); add("target", floors.target.reachable ? floors.target.price : null);
  if (spike) add("spikeBreakEven", floors.spikeBreakEven.price);
  add("low", b.low); add("high", b.high); add("optimal", b.optimal); add("indifferent", b.indifferent);
  if (b.revenueBest) add("revenueBest", b.revenueBest.price);
  add("price", n.price); n.candidates.forEach(function (p) { add("candidate", p); });
  rows.sort(function (x, y) { return x.price - y.price || ORDER.indexOf(x.id) - ORDER.indexOf(y.id); });

  var mine = read(n.price);
  var top = at(normal, q, m, b.high);
  var ceiling = { atPrice: b.high, cost: r6(Math.max(0, (b.high + c.usageRevenue) * (1 - q - m))), now: c.costToServe };
  ceiling.cut = ceiling.now > 0 ? share6(1 - ceiling.cost / ceiling.now) : null;
  ceiling.even = r6((b.high + c.usageRevenue) * (1 - q));
  if (!floors.target.reachable) { ceiling.cost = null; ceiling.cut = null; }

  // ---- uncertainty at the edges
  var edgeUncertain = room.exists && b.highInterval && floors.target.reachable && floors.target.price >= b.highInterval.lo && floors.target.price <= b.highInterval.hi;
  var nearEdge = (b.lowInterval && n.price >= b.lowInterval.lo && n.price <= b.lowInterval.hi) ? "low" : (b.highInterval && n.price >= b.highInterval.lo && n.price <= b.highInterval.hi) ? "high" : null;
  var spikeLoses = !!(spike && mine.spike.reading === "loses");

  // ---- the verdict, AAJ's view
  var R = room.exists ? money(room.low) + " to " + money(room.high) : null, tgt = pct(m), P = money(n.price);
  var verdict;
  if (!room.exists) {
    var text = room.why === "unreachable" ? "No price meets your " + tgt + " target: fees take " + pct(q) + " of revenue, so the most any price keeps is " + pct(1 - q) + "."
      : room.why === "cost" ? "No price buyers accept covers the cost to serve. The top of their range, " + money(b.high) + ", is below break-even, " + money(floors.breakEven.price) + "."
      : "No price buyers accept meets your " + tgt + " target. At the top of their range, " + money(b.high) + ", all-in margin is " + pct(top.margin) + "; the target needs " + money(floors.target.price) + ".";
    verdict = { level: "fix", label: LEVELS.fix, text: text };
  } else {
    var why = [];
    if (!mine.inRoom) why.push("Your price, " + P + ", is " + (mine.buyers === "above" ? "above the range buyers accept" : mine.buyers === "below" ? "below the range buyers accept" + (mine.normal.reading === "meets" ? "" : mine.normal.reading === "loses" ? " and loses money" : " and under your target") : mine.normal.reading === "loses" ? "inside buyers' range but loses money" : "inside buyers' range but under your target") + ".");
    if (spikeLoses) why.push((mine.inRoom ? "Your price, " + P + ", loses" : "It also loses") + " money at " + times(spike.multiplier) + " usage.");
    if (b.source === "estimate") why.push("The range was typed in, not measured.");
    if (edgeUncertain) why.push("The target price sits inside the survey's margin of error at the top of the range.");
    var base = "Prices from " + R + " meet your " + tgt + " target and sit inside the range buyers accept.";
    verdict = why.length ? { level: "check", label: LEVELS.check, text: base + " " + why.join(" ") }
      : { level: "clear", label: LEVELS.clear, text: "Your price, " + P + ", sits inside the range buyers accept (" + money(b.low) + " to " + money(b.high) + ") and meets your " + tgt + " target" + (spike ? " at normal usage, and still makes money at " + times(spike.multiplier) + "." : ".") };
  }
  verdict.basis = "AAJ's view: the room is where the range buyers accept and your target margin overlap.";

  // ---- the fixes, in a fixed order; the first is the first thing to fix
  var fixes = [];
  function fix(id, text, skill) { fixes.push({ id: id, text: text, skill: skill || null }); }
  if (!room.exists) {
    if (room.why === "unreachable") fix("lower-target", "Lower your target: fees take " + pct(q) + " of revenue, so no price keeps more than " + pct(1 - q) + ".", null);
    else fix(room.why === "cost" ? "cut-cost" : "cut-cost-or-target", (room.why === "cost" ? "Cut the cost to serve. " : "Cut the cost to serve, or lower your target. ") +
      "To meet your " + tgt + " target at the top of buyers' range, " + money(b.high) + ", " + unit + " can cost at most " + money(ceiling.cost) + " to serve; it costs " + money(c.costToServe) + " today" + (ceiling.cut !== null && ceiling.cut > 0 ? ", so the cost has to fall by " + pct(ceiling.cut) : "") + "." +
      (room.why === "cost" ? " Just to break even there, it can cost at most " + money(ceiling.even) + "." : ""), SKILL.cost);
  } else {
    if (mine.normal.reading === "loses") fix("raise-loses", "Raise the price: at " + P + " each unit loses money. The room starts at " + money(room.low) + ".");
    else if (mine.normal.reading === "under") fix("raise-target", "Raise the price to at least " + money(room.low) + ": at " + P + " all-in margin is " + pct(mine.normal.margin) + ", under your " + tgt + " target.");
    if (mine.buyers === "above") fix("lower-above", "Bring the price down into buyers' range: above " + money(b.high) + ", too many buyers call it too expensive. Prices from " + R + " meet your target.");
    if (spikeLoses) fix("bill-spike", "Bill for heavy usage, or cap it: at " + times(spike.multiplier) + " usage " + unit + " loses money below " + money(floors.spikeBreakEven.price) + ", and your price is " + P + ". Compare a hybrid with credits, or usage pricing" + (room.spike && room.spike.exists ? "; or raise the price to at least " + money(room.spike.low) + ", inside the room." : ".") , SKILL.cost);
    if (mine.buyers === "below" && mine.normal.reading === "meets") fix("raise-below", "Raise the price into buyers' range: below " + money(b.low) + ", enough buyers call it too cheap to doubt the quality. Prices from " + R + " meet your target.");
    if (b.source === "estimate") fix("measure", "Measure the range with buyers: it was typed in, not read from a survey.", SKILL.buyers);
    if (edgeUncertain) fix("more-answers", "Get more answers: your target price, " + money(floors.target.price) + ", sits inside the 90% interval on the top of the range (" + money(b.highInterval.lo) + " to " + money(b.highInterval.hi) + "), so the room may be thinner than it looks.", SKILL.buyers);
  }
  if (!fixes.length) fix("none", "Nothing to fix first. Read the room again when model prices, usage or your price change.");

  // ---- checks beside the verdict
  var findings = [];
  if (room.exists && spike && floors.spikeBreakEven.price > room.low) findings.push({ level: room.spike.exists ? "note" : "warn", id: "spike-floor",
    text: room.spike.exists ? "At " + times(spike.multiplier) + " usage " + unit + " loses money below " + money(floors.spikeBreakEven.price) + ", so the part of the room that is safe at the spike runs from " + money(room.spike.low) + " to " + money(room.spike.high) + "."
      : "At " + times(spike.multiplier) + " usage " + unit + " loses money below " + money(floors.spikeBreakEven.price) + ", above the whole room: every price buyers accept loses money when usage spikes." });
  if (nearEdge) findings.push({ level: "note", id: "price-near-edge", text: "Your price sits inside the 90% interval on the " + (nearEdge === "low" ? "bottom" : "top") + " of the range, so the survey cannot say whether it is " + (nearEdge === "low" ? "below" : "above") + " the range or inside it." });
  ["optimal", "indifferent"].forEach(function (k) {
    if (b[k] !== null && (b[k] < b.low || b[k] > b.high)) findings.push({ level: "note", id: k + "-outside", text: "The " + POINT[k].toLowerCase() + ", " + money(b[k]) + ", sits outside the range. Check the survey answers before you rely on it." });
  });
  if (b.revenueBest) {
    var g = b.revenueBest, pos = inRoom(g.price) ? "sits inside the room" : where(b, g.price) !== "inside" ? "sits " + where(b, g.price) + " the range buyers accept" : "earns the most revenue but misses your target";
    findings.push({ level: "note", id: "revenue-best", text: "On the price ladder, " + money(g.price) + " earns the most revenue" + (g.settled === false ? ", though not by a settled margin" + (g.low !== null && g.low !== g.high ? " (" + money(g.low) + " to " + money(g.high) + " in play)" : "") : "") + ". It " + pos.replace(/^earns/, "earns") + "." });
  }
  if (floors.breakEven.coveredByUsage) findings.push({ level: "note", id: "covered-by-usage", text: "Usage billed beyond the plan covers the cost to serve on its own, so every price breaks even at normal usage." });

  // ---- the reading in sentences, so every surface that shows it says the same thing
  var lines = [];
  lines.push(room.exists ? "The room: " + R + ", for " + unit + "." : "No room: no price buyers accept meets your " + tgt + " target.");
  var floor = [floors.breakEven.coveredByUsage ? "break-even at any price, because usage billed covers the cost" : "break-even at " + money(floors.breakEven.price)];
  floor.push(floors.target.reachable ? "your " + tgt + " target at " + money(floors.target.price) : "no price reaches your " + tgt + " target");
  if (spike) floor.push("break-even at " + times(spike.multiplier) + " usage at " + money(floors.spikeBreakEven.price));
  lines.push("Cost floor: " + floor.join("; ") + ".");
  lines.push("Buyers: they accept " + money(b.low) + " to " + money(b.high) + (b.source === "survey" ? " (read from a survey" + (b.respondents ? ", " + group(b.respondents) + " answers" : "") + ")" : " (an estimate, typed in)") + (b.optimal !== null ? "; optimal price point " + money(b.optimal) : "") + (b.indifferent !== null ? "; indifference price point " + money(b.indifferent) : "") + ".");
  lines.push("Your price, " + P + ": " + (mine.buyers === "inside" ? "inside buyers' range" : mine.buyers + " buyers' range") + "; all-in margin " + (mine.normal.margin === null ? "none" : pct(mine.normal.margin)) + (spike ? ", " + (mine.spike.margin === null ? "none" : pct(mine.spike.margin)) + " at " + times(spike.multiplier) : "") + ".");
  if (ceiling.cost !== null) lines.push("Cost headroom: to meet your " + tgt + " target at the top of the range, " + money(b.high) + ", " + unit + " can cost at most " + money(ceiling.cost) + " to serve. It costs " + money(c.costToServe) + " today.");
  if (n.candidates.length) {
    var inside = n.candidates.filter(inRoom).sort(function (x, y) { return x - y; }), out = n.candidates.filter(function (p) { return !inRoom(p); }).sort(function (x, y) { return x - y; });
    lines.push("Candidates in the room: " + (inside.length ? inside.map(money).join(", ") : "none") + ". Outside it: " + (out.length ? out.map(money).join(", ") : "none") + ".");
  }
  var notes = ["Every price and cost here is for " + unit + ", in one currency. A survey and a cost model of different units give a room that means nothing."];
  notes.push("All-in margin at a price = 1 \u2212 fees \u2212 cost to serve \u00f7 (price + usage billed). Usage is held as it is: a new price can change how much people use.");
  if (!spike) notes.push("No spike usage given, so the room is read at normal usage only.");
  notes.push("AAJ's view: the room says which prices work for buyers and for margin. It does not say which price in the room earns the most.");

  return { product: n.product, unit: n.unit, currency: n.currency, price: n.price, candidates: n.candidates, buyers: b, cost: c, floors: floors, room: room,
    yours: mine, topOfRange: top, ceiling: ceiling, rows: rows, verdict: verdict, fixes: fixes, first: fixes[0], findings: findings, lines: lines, notes: notes,
    rules: { MAX_CANDIDATES: MAX_CANDIDATES, ORDER: "cost, price, spike, perception, measurement" } };
}

// Example Co. is fictional. Its buyers' figures are the willingness-to-pay engine's demo result; its costs are the
// ai-inference-pricing engine's demo, one seat at a time ("perUnit"), rounded to the cent.
var DEMO = { product: "Example Co. Team plan", unit: "seat a month", currency: "$", price: 49, candidates: [29, 59, 79],
  buyers: { source: "survey", respondents: 115, low: 35.63, high: 81.47, lowInterval: [33.75, 37.59], highInterval: [75.67, 85.46], optimal: 53.33, indifferent: 53.23,
    revenueBest: { price: 59, low: 49, high: 59, settled: false } },
  cost: { costToServe: 5.91, usageRevenue: 0, feeShare: 0.07, targetMargin: 0.7, spike: { multiplier: 2.5, costToServe: 11.76, usageRevenue: 5.25 } } };
function demo() { return JSON.parse(JSON.stringify(DEMO)); }

/* aaj:core:end */

/* ─────────────────────────── output ─────────────────────────── */

function pad(s, w) { s = String(s); while (s.length < w) s += " "; return s; }
function lpad(s, w) { s = String(s); while (s.length < w) s = " " + s; return s; }
function table(head, rows) {
  var w = head.map(function (h, i) { return Math.max(h.length, Math.max.apply(null, rows.map(function (r) { return String(r[i]).length; }).concat([0]))); });
  var line = function (r) { return "  " + r.map(function (c, i) { return i <= 1 ? pad(c, w[i]) : lpad(c, w[i]); }).join("   ").replace(/\s+$/, ""); };
  return [line(head), "  " + w.map(function (x) { return new Array(x + 1).join("-"); }).join("   ")].concat(rows.map(line));
}
function lines(text, indent) {
  var words = String(text).split(/\s+/), out = [], cur = "";
  words.forEach(function (w) { if (cur && (cur + " " + w).length > 92) { out.push(cur); cur = w; } else cur = cur ? cur + " " + w : w; });
  if (cur) out.push(cur);
  return out.map(function (l) { return indent + l; });
}
function wrap(text, indent) { return lines(text, indent + "  ").map(function (l, i) { return i === 0 ? indent + "- " + l.slice(indent.length + 2) : l; }); }

function render(r) {
  var money = moneyIn(r.currency), out = [], spike = r.cost.spike;
  out.push("AAJ pricing and AI margin lab");
  out.push("------------------------------------------------------------------");
  if (r.product || r.unit) out.push("  " + (r.product || "Prices") + (r.unit ? " (one " + r.unit.replace(/^(?:per|a|an|one)\s+/i, "") + ")" : ""));
  out = out.concat(lines(r.verdict.label + ": " + r.verdict.text, "  "));
  out = out.concat(lines("(" + r.verdict.basis + ")", "  "));
  out.push("");
  out.push("First thing to fix");
  out = out.concat(lines(r.first.text, "  "));
  out.push("");
  out.push("The reading");
  r.lines.forEach(function (l) { out = out.concat(wrap(l, "  ")); });
  out.push("");
  out.push("Prices in play, lowest first");
  var head = ["Price", "What it is", "Buyers", "Margin"];
  if (spike) head.push("At " + times(spike.multiplier));
  head.push("Reading");
  out = out.concat(table(head, r.rows.map(function (x) {
    var row = [money(x.price), x.label, x.buyers === "inside" ? "in range" : x.buyers + " range", x.normal.margin === null ? "none" : pct(x.normal.margin)];
    if (spike) row.push(x.spike.margin === null ? "none" : pct(x.spike.margin));
    row.push(x.inRoom ? "In the room" : READING[x.normal.reading]);
    return row;
  })));
  if (r.fixes.length > 1) {
    out.push("");
    out.push("Then");
    r.fixes.slice(1).forEach(function (f) { out = out.concat(wrap(f.text, "  ")); });
  }
  if (r.findings.length) {
    out.push("");
    out.push("Checks");
    r.findings.forEach(function (f) { out = out.concat(wrap((f.level === "warn" ? "Warning: " : "") + f.text, "  ")); });
  }
  out.push("");
  r.notes.forEach(function (n) { out = out.concat(lines(n, "  ")); });
  return out.join("\n");
}

/* ─────────────────────────── cli ─────────────────────────── */

function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log(require('fs').readFileSync(__filename, 'utf8').split('*/')[0].replace(/^#!.*\n/, '').replace(/^\/\*/, ''));
    return;
  }
  try {
    const flags = ['--demo', '--json'];
    const isJson = (a) => /^\s*[\[{]/.test(a);
    const inputs = (argv.includes('--demo') ? 1 : 0) + argv.filter(isJson).length;
    if (inputs > 1) throw inputError('Give one input: --demo, or one JSON argument.', 'A shell splits JSON at its spaces unless the whole of it sits inside single quotes.');
    const odd = argv.filter((a) => !flags.includes(a) && !isJson(a));
    if (odd.length) throw inputError(odd[0].trim() ? 'Unrecognised argument "' + shown(odd[0], 40) + '".' : 'The argument is empty.', 'Give your figures as one JSON argument.');
    const asJson = argv.includes('--json');
    let cfg;
    if (inputs === 0 || argv.includes('--demo')) {
      cfg = demo();
      if (!asJson) console.log('(' + (argv.includes('--demo') ? 'demo' : 'no figures, so a demo') + ': Example Co., a fictional company, with invented figures)\n');
    } else {
      try { cfg = JSON.parse(argv.find(isJson)); }
      catch (e) { console.error('error: Invalid JSON. Run --help for the config.'); process.exit(1); }
    }
    const result = run(cfg);
    console.log(asJson ? JSON.stringify(result, null, 2) : render(result));
  } catch (e) {
    if (!e.isInputError) throw e;
    console.error('error: ' + e.message);
    if (e.hint) console.error('       ' + e.hint);
    console.error('\nRun --help for the config, or --demo for a worked example.');
    process.exit(1);
  }
}

if (require.main === module) main();

module.exports = { run, render, normalise, demo, at, floorAt, where, number, moneyIn, pct, times, DEMO, LEVELS, READING, POINT, ORDER, SKILL,
  FIELDS, BUYER_FIELDS, BEST_FIELDS, COST_FIELDS, SPIKE_FIELDS, MIN_PRICE, MAX_PRICE, MAX_CANDIDATES, MAX_SPIKE, LABEL_MAX };
