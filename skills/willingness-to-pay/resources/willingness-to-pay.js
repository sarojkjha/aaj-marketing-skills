#!/usr/bin/env node
/*
 * AAJ Willingness to Pay: engine
 * Part of the "willingness-to-pay" Agent Skill.
 *
 * Reads the answers to a pricing survey two ways. Van Westendorp's four
 * questions give the range of prices buyers accept. A Gabor-Granger price
 * ladder gives the share who say they would buy at each price, and the price
 * that earns the most. Every result carries a 90% interval, so a thin sample
 * shows up as a wide interval and not as a confident price. The free browser
 * tool (aajconsult.com/tools/price-sensitivity-analyzer) runs this same code.
 *
 * Usage
 *   node willingness-to-pay.js                    # demo: Example Co., a fictional company, invented answers
 *   node willingness-to-pay.js '<json-config>'    # your own answers (see below)
 *   node willingness-to-pay.js --json '<json>'    # the result as JSON
 *   node willingness-to-pay.js --help
 *   One input a run: the demo or one JSON argument.
 *
 * Config (JSON). Give "vanWestendorp", "gaborGranger" or both. Every price is in one
 * currency and for the same thing: one seat a month, one account a month, one task.
 *
 *   {
 *     "product": "Example Co. Team plan",   // optional label, one line
 *     "unit": "seat a month",               // optional: what one price buys
 *     "currency": "$",                      // optional: a symbol or a code such as EUR, up to 4 characters;
 *                                           //   "" prints amounts with no symbol (default $)
 *     "currentPrice": 49,                   // optional: your price today, placed against the answers
 *     "unitCost": 12,                       // optional, with gaborGranger: your cost to serve one unit
 *
 *     "vanWestendorp": {
 *       "responses": [                      // one row per respondent, four prices in this order:
 *         [20, 40, 70, 100],                //   too cheap, a bargain, getting expensive, too expensive
 *         [15, 35, 60, 90]
 *       ]
 *       // or "csv": the same answers as text, as pasted into the browser tool, with a header
 *       //   row naming the four columns in any order, or no header and the order above:
 *       //   "too_cheap,bargain,getting_expensive,too_expensive\n20,40,70,100\n15,35,60,90"
 *     },
 *
 *     "gaborGranger": {
 *       "prices": [29, 49, 79, 99, 149],    // the prices on your ladder, 2 to 20 of them
 *       "highestAccepted": [79, 49, 0, 149] // one per respondent: the highest of those prices they said
 *                                           //   they would buy at; 0 = none of them
 *       // or, when you only have the totals:
 *       //   "buyers": [172, 141, 97, 58, 21],  // respondents who would buy at each price, same order as "prices"
 *       //   "asked": 200                        // respondents asked
 *     }
 *   }
 *
 * Strict inputs
 *   Unknown fields, a non-number where a number belongs, a row without four prices, a
 *   "highestAccepted" that is not on the ladder, more buyers at a higher price than at a
 *   lower one, a line of "csv" that cannot be read: each stops with an error naming the
 *   field. The browser tool reads pasted text leniently and lists what it skipped; this
 *   engine refuses it instead. A respondent's prices that are out of order, zero or under
 *   0.001 are not an input error: they are careless answers, left out and counted.
 *
 * Limits
 *   10 to 5,000 Van Westendorp rows. 2 to 20 ladder prices and 10 to 20,000 respondents
 *   asked. Prices from 0.001 to 1,000,000,000: for a smaller price, use a larger unit, such
 *   as 1,000 tasks. A label is one line of up to 80 characters.
 *
 * Method
 *   Van Westendorp. Four cumulative curves over the prices respondents gave:
 *     Too cheap     = share whose too-cheap price is at or above p         (falls as p rises)
 *     Not cheap     = 1 - share whose bargain price is at or above p       (rises)
 *     Not expensive = 1 - share whose expensive price is at or below p     (falls)
 *     Too expensive = share whose too-expensive price is at or below p     (rises)
 *   and the four prices where they cross, by straight-line interpolation between the two
 *   answered prices either side of the crossing:
 *     Point of marginal cheapness      Too cheap x Not cheap             (bottom of the range)
 *     Optimal price point              Too cheap x Too expensive
 *     Indifference price point         Not cheap x Not expensive
 *     Point of marginal expensiveness  Too expensive x Not expensive     (top of the range)
 *   Survey platforms draw these curves in slightly different ways. This is the common
 *   convention, stated here and applied the same way every time.
 *
 *   Gabor-Granger. A respondent who accepts a price is taken to accept every lower one, so
 *     Would buy at p        = share whose highest accepted price is at or above p
 *     Revenue per 100 asked = p x share x 100
 *     Profit per 100 asked  = (p - unitCost) x share x 100, when you give a unit cost
 *     Elasticity to the next price: the change in the share over its midpoint, divided by
 *       the change in price over its midpoint (arc elasticity). Below -1, raising the
 *       price to the next step loses more buyers than the higher price brings in.
 *   The price that earns the most is the ladder price with the highest revenue (or profit).
 *   On a tie the lower price wins, because it earns the same from more buyers.
 *
 *   Intervals. Each Van Westendorp point: the 5th to 95th percentile of the point over
 *   500 resamples of the respondents, drawn with replacement from a fixed seed, so the
 *   same answers always give the same interval. Each Gabor-Granger share: a 90% Wilson
 *   score interval. The best Gabor-Granger price: the share of 500 resamples in which
 *   each price earned the most.
 *
 * Tool rules (AAJ's choices, not benchmarks)
 *   MIN_RESPONSES = 10    fewer usable answers than this and the engine does not run
 *   WIDE_INTERVAL = 25%   a Van Westendorp interval wider than a quarter of its point is called wide
 *   CLEAR_SHARE = 90%     a Gabor-Granger price is called settled when it earns the most in at
 *                         least 90% of resamples; otherwise the result names the prices in play
 *
 * What it leaves out, on purpose
 *   It does not field the survey or supply respondents. It does not run conjoint analysis,
 *   which prices features against each other and needs a designed survey and a statistical
 *   model. It reads one product at one description: it cannot choose your value metric or
 *   your tiers. Both methods measure what people say, not what they pay.
 *
 * Sources
 *   Van Westendorp   P. van Westendorp, "NSS Price Sensitivity Meter (PSM): A new approach to
 *                    study consumer perception of prices", ESOMAR Congress, 1976
 *   Gabor-Granger    A. Gabor and C. W. J. Granger, "Price as an Indicator of Quality: Report
 *                    on an Enquiry", Economica, 1966
 *   Wilson interval  E. B. Wilson, "Probable inference, the law of succession, and statistical
 *                    inference", Journal of the American Statistical Association 22, 1927
 *   Resampling       B. Efron, "Bootstrap methods: another look at the jackknife", The Annals
 *                    of Statistics 7, 1979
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

var MIN_RESPONSES = 10;       // below this the curves are too coarse to cross meaningfully
var WIDE_INTERVAL = 0.25;     // tool rule: an interval wider than 25% of its estimate is "wide"
var CLEAR_SHARE = 0.9;        // tool rule: a ladder price is settled when it wins 90% of resamples
var DRAWS = 500;              // resamples behind every interval
var VW_SEED = 20260925;       // fixed seeds: the same answers always give the same intervals
var GG_SEED = 20261218;
var Z90 = 1.6448536269514722; // two-sided 90%
var MAX_ROWS = 5000, MAX_ASKED = 20000, MIN_PRICES = 2, MAX_PRICES = 20, MIN_PRICE = 0.001, MAX_PRICE = 1e9, LABEL_MAX = 80;

/* ---------------- parsing pasted text ---------------- */

function splitRow(line, delim) {
  if (delim !== ",") return delim === "ws" ? line.trim().split(/\s+/) : line.split(delim);
  var out = [], cur = "", q = false;
  for (var i = 0; i < line.length; i++) {
    var ch = line[i];
    if (ch === '"') { if (q && line[i + 1] === '"') { cur += '"'; i++; } else q = !q; }
    else if (ch === "," && !q) { out.push(cur); cur = ""; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}

function toNumber(s) {
  var t = String(s == null ? "" : s).trim().replace(/[^0-9.\-]/g, "");
  if (!t || t === "." || t === "-") return null;
  var v = Number(t);
  return isFinite(v) ? v : null;
}

var KEYS = ["tooCheap", "cheap", "expensive", "tooExpensive"];

function headerKey(h) {
  var s = String(h).toLowerCase().replace(/[_\-]+/g, " ");
  if (/too\s*(cheap|low)|so\s*cheap|poor quality|quality/.test(s)) return "tooCheap";
  if (/too\s*(expensive|high)|so\s*expensive|not consider|wouldn.?t buy|would not buy/.test(s)) return "tooExpensive";
  if (/bargain|good value|great buy|cheap/.test(s)) return "cheap";
  if (/expensive|getting|pricey|high/.test(s)) return "expensive";
  return null;
}

function parse(text) {
  // Keep each line's number as it is in the pasted text, blank lines included.
  var raw = String(text || "").split(/\r?\n/), lines = [], nums = [];
  // Blank lines are skipped, but a line is not trimmed: in tab-separated text a leading tab is an
  // empty first cell, and trimming it would shift every price one column left.
  raw.forEach(function (l, i) { if (l.trim()) { lines.push(l); nums.push(i + 1); } });
  var res = { rows: [], unreadable: 0, header: false, mapping: KEYS.slice(), dropped: [], lineOf: [] };
  if (!lines.length) return res;
  var first = lines[0];
  var delim = first.indexOf("\t") >= 0 ? "\t" : first.indexOf(",") >= 0 ? "," : first.indexOf(";") >= 0 ? ";" : "ws";
  var cells0 = splitRow(first, delim);
  if (cells0.some(function (c) { return toNumber(c) === null && String(c).trim() !== ""; })) {
    res.header = true;
    var mapped = cells0.map(headerKey);
    // Two columns matched to one question (another survey question can say "quality" or
    // "expensive"): the Van Westendorp questions all ask about a price, so keep the one that does.
    KEYS.forEach(function (k) {
      var at = mapped.map(function (m, i) { return m === k ? i : -1; }).filter(function (i) { return i >= 0; });
      if (at.length < 2) return;
      var priced = at.filter(function (i) { return /price|cost|pay/i.test(cells0[i]); });
      if (priced.length === 1) at.forEach(function (i) { if (i !== priced[0]) mapped[i] = null; });
    });
    var complete = KEYS.every(function (k) { return mapped.filter(function (m) { return m === k; }).length === 1; });
    if (complete) res.mapping = mapped;
    else if (cells0.length > 4) {
      // A full survey export: without all four questions named, reading the first four columns
      // would read the wrong ones (a timestamp, an email). Name what is missing instead.
      res.missing = KEYS.filter(function (k) { return mapped.filter(function (m) { return m === k; }).length !== 1; })
        .map(function (k) { return { key: k, found: mapped.filter(function (m) { return m === k; }).length }; });
      return res;
    }
    lines = lines.slice(1); nums = nums.slice(1);
    // Some survey exports put a second header line under the questions ("Response"); with no
    // number in any price column it is skipped, and the result says so.
    if (lines.length && complete) {
      var c1 = splitRow(lines[0], delim);
      if (res.mapping.every(function (k, i) { return !k || (String(c1[i] || "").trim() !== "" && toNumber(c1[i]) === null); })) { res.subHeader = nums[0]; lines = lines.slice(1); nums = nums.slice(1); }
    }
  }
  lines.forEach(function (l, li) {
    var cells = splitRow(l, delim), row = {}, ok = true, line = nums[li];
    res.mapping.forEach(function (k, i) {
      if (!k) return;
      var v = toNumber(cells[i]);
      if (v === null) ok = false; else row[k] = v;
    });
    if (ok && KEYS.every(function (k) { return k in row; })) { res.rows.push(row); res.lineOf.push(line); }
    else { res.unreadable++; res.dropped.push({ line: line, reason: "not four numbers" }); }
  });
  return res;
}

/* ---------------- cleaning ---------------- */

// Every row left out is listed with its line (blank lines skipped) and the reason.
// With a floor, a price above zero and under it is left out too: the strict engine reads no price that small.
function cleanRows(rows, lineOf, floor) {
  var valid = [], inconsistent = 0, nonPositive = 0, small = 0, dropped = [];
  rows.forEach(function (r, i) {
    var line = lineOf ? lineOf[i] : i + 1;
    if (r.tooCheap <= 0 || r.cheap <= 0 || r.expensive <= 0 || r.tooExpensive <= 0) { nonPositive++; dropped.push({ line: line, reason: "a zero or negative price" }); return; }
    if (floor && (r.tooCheap < floor || r.cheap < floor || r.expensive < floor || r.tooExpensive < floor)) { small++; dropped.push({ line: line, reason: "a price under " + floor }); return; }
    if (!(r.tooCheap <= r.cheap && r.cheap <= r.expensive && r.expensive <= r.tooExpensive && r.tooCheap < r.tooExpensive)) {
      inconsistent++;
      var why = r.tooCheap > r.tooExpensive || r.tooCheap === r.tooExpensive ? "too cheap is not below too expensive"
        : r.tooCheap > r.cheap ? "too cheap is above cheap" : r.cheap > r.expensive ? "cheap is above expensive" : "expensive is above too expensive";
      dropped.push({ line: line, reason: why }); return;
    }
    valid.push(r);
  });
  return { valid: valid, inconsistent: inconsistent, nonPositive: nonPositive, small: small, dropped: dropped };
}

/* ---------------- Van Westendorp: curves and crossings ---------------- */

function lowerBound(a, x) { var lo = 0, hi = a.length; while (lo < hi) { var m = (lo + hi) >> 1; if (a[m] < x) lo = m + 1; else hi = m; } return lo; }
function upperBound(a, x) { var lo = 0, hi = a.length; while (lo < hi) { var m = (lo + hi) >> 1; if (a[m] <= x) lo = m + 1; else hi = m; } return lo; }
function sorted(rows, k) { return rows.map(function (r) { return r[k]; }).sort(function (a, b) { return a - b; }); }

function curvesFor(rows) {
  var n = rows.length;
  var s = { tc: sorted(rows, "tooCheap"), ch: sorted(rows, "cheap"), ex: sorted(rows, "expensive"), te: sorted(rows, "tooExpensive") };
  return {
    n: n,
    tooCheap:     function (p) { return (n - lowerBound(s.tc, p)) / n; },
    notCheap:     function (p) { return 1 - (n - lowerBound(s.ch, p)) / n; },
    notExpensive: function (p) { return 1 - upperBound(s.ex, p) / n; },
    tooExpensive: function (p) { return upperBound(s.te, p) / n; },
    grid: (function () {
      var all = s.tc.concat(s.ch, s.ex, s.te).sort(function (a, b) { return a - b; });
      return all.filter(function (v, i) { return i === 0 || v !== all[i - 1]; });
    })()
  };
}

// Price where a falling curve meets a rising one, by linear interpolation
// between the two grid prices either side of the crossing.
function cross(grid, fall, rise) {
  var prev = null;
  for (var i = 0; i < grid.length; i++) {
    var d = fall(grid[i]) - rise(grid[i]);
    if (d <= 0) {
      if (i === 0 || prev === null) return grid[i];
      var p0 = grid[i - 1];
      return p0 + (grid[i] - p0) * (prev / (prev - d));
    }
    prev = d;
  }
  return null;
}

function points(rows) {
  var c = curvesFor(rows);
  return {
    pmc: cross(c.grid, c.tooCheap, c.notCheap),
    opp: cross(c.grid, c.tooCheap, c.tooExpensive),
    ipp: cross(c.grid, c.notExpensive, c.notCheap),
    pme: cross(c.grid, c.notExpensive, c.tooExpensive)
  };
}

/* ---------------- resampling ---------------- */

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    var t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function quantile(sortedArr, q) {
  if (!sortedArr.length) return null;
  var i = Math.min(sortedArr.length - 1, Math.max(0, Math.ceil(q * sortedArr.length) - 1));
  return sortedArr[i];
}

// The four crossings over B resamples of the respondents. Each resample is counted, not sorted: every answered
// price has a place in one ascending list, a resample adds one to four places per respondent drawn, and a
// single pass up the list reads the four curves and their crossings. The arithmetic at each price is the same
// as points() on the resampled rows, so the two agree to the last digit.
function bootstrap(rows, B, seed) {
  var rnd = mulberry32(seed), n = rows.length, acc = { pmc: [], opp: [], ipp: [], pme: [] }, order = ["pmc", "opp", "ipp", "pme"];
  var all = [];
  rows.forEach(function (r) { all.push(r.tooCheap, r.cheap, r.expensive, r.tooExpensive); });
  all.sort(function (a, b) { return a - b; });
  var grid = all.filter(function (v, i) { return i === 0 || v !== all[i - 1]; }), m = grid.length;
  var at = new Int32Array(4 * n);
  rows.forEach(function (r, i) { at[4 * i] = lowerBound(grid, r.tooCheap); at[4 * i + 1] = lowerBound(grid, r.cheap); at[4 * i + 2] = lowerBound(grid, r.expensive); at[4 * i + 3] = lowerBound(grid, r.tooExpensive); });
  var cTc = new Int32Array(m), cCh = new Int32Array(m), cEx = new Int32Array(m), cTe = new Int32Array(m);
  var res = [null, null, null, null], prev = [0, 0, 0, 0], done = [false, false, false, false], d = [0, 0, 0, 0];
  for (var b = 0; b < B; b++) {
    var g, q;
    for (g = 0; g < m; g++) { cTc[g] = 0; cCh[g] = 0; cEx[g] = 0; cTe[g] = 0; }
    for (var i = 0; i < n; i++) { var j = 4 * Math.floor(rnd() * n); cTc[at[j]]++; cCh[at[j + 1]]++; cEx[at[j + 2]]++; cTe[at[j + 3]]++; }
    for (q = 0; q < 4; q++) { res[q] = null; done[q] = false; }
    var belowTc = 0, belowCh = 0, uptoEx = 0, uptoTe = 0, first = true, p0 = 0;
    for (g = 0; g < m; g++) {
      if (cTc[g] + cCh[g] + cEx[g] + cTe[g] === 0) continue;   // not a price in this resample
      var p = grid[g];
      uptoEx += cEx[g]; uptoTe += cTe[g];
      var tooCheap = (n - belowTc) / n, notCheap = 1 - (n - belowCh) / n, notExpensive = 1 - uptoEx / n, tooExpensive = uptoTe / n;
      d[0] = tooCheap - notCheap; d[1] = tooCheap - tooExpensive; d[2] = notExpensive - notCheap; d[3] = notExpensive - tooExpensive;
      for (q = 0; q < 4; q++) {
        if (done[q]) continue;
        if (d[q] <= 0) { res[q] = first ? p : p0 + (p - p0) * (prev[q] / (prev[q] - d[q])); done[q] = true; }
        else prev[q] = d[q];
      }
      belowTc += cTc[g]; belowCh += cCh[g]; p0 = p; first = false;
      if (done[0] && done[1] && done[2] && done[3]) break;
    }
    for (q = 0; q < 4; q++) if (res[q] !== null) acc[order[q]].push(res[q]);
  }
  var out = {};
  order.forEach(function (k) {
    var a = acc[k].sort(function (x, y) { return x - y; });
    out[k] = { lo: quantile(a, 0.05), hi: quantile(a, 0.95), draws: a.length };
  });
  return out;
}

/* ---------------- Van Westendorp: the reading ---------------- */

var LABEL = { pmc: "point of marginal cheapness", opp: "optimal price point", ipp: "indifference price point", pme: "point of marginal expensiveness" };
function pct(v) { return Math.round(v * 100) + "%"; }
function plain2(v) { return v.toFixed(2); }

// The reading of cleaned rows. "given" is every row handed in, "unreadable" the rows that were not four
// numbers, "dropped" every row left out with its line or row number. opts.moneyFor takes the points and their
// intervals and returns how to print a price (without it the notes print two decimals and no symbol, as the
// browser tool does); opts.where is the word for a dropped row's place.
function vwRead(cl, given, unreadable, dropped, opts) {
  var where = opts.where || "line";
  var pt = points(cl.valid);
  var ci = bootstrap(cl.valid, opts.bootstrap || DRAWS, opts.seed || VW_SEED);
  var money = opts.moneyFor ? opts.moneyFor({ points: pt, intervals: ci }) : plain2;
  var c = curvesFor(cl.valid);
  var findings = [];

  var removedAll = cl.inconsistent + cl.nonPositive + (cl.small || 0) + unreadable;
  if (removedAll > 0) {
    findings.push({ level: "info", id: "removed", text: removedAll + " of " + given +
      " responses " + (removedAll === 1 ? "was" : "were") + " left out: " + [cl.inconsistent ? cl.inconsistent + " with prices out of order (too cheap should be the lowest, too expensive the highest)" : "",
        cl.nonPositive ? cl.nonPositive + " with a zero or negative price" : "",
        cl.small ? cl.small + " with a price under " + MIN_PRICE + ", the smallest this engine reads" : "",
        unreadable ? unreadable + " that could not be read as four numbers" : ""].filter(Boolean).join("; ") + ". " +
      "By " + where + ": " + dropped.slice(0, 12).map(function (d) { return d.line + " (" + d.reason + ")"; }).join(", ") + (dropped.length > 12 ? ", and " + (dropped.length - 12) + " more" : "") + "." });
  }
  var hasRange = pt.pmc !== null && pt.pme !== null && pt.pmc < pt.pme;
  if (!hasRange) findings.push({ level: "fix", id: "no-range", text: "The curves do not produce an acceptable range: the point of marginal cheapness is not below the point of marginal expensiveness. Respondents disagree too much about what this is worth, or they pictured different products. Check the product description and who you asked." });

  ["pmc", "opp", "ipp", "pme"].forEach(function (k) {
    var v = pt[k], iv = ci[k];
    if (v !== null && iv.lo !== null && (iv.hi - iv.lo) / v > WIDE_INTERVAL) {
      findings.push({ level: "warn", id: "wide-" + k, text: "The " + LABEL[k] + " could plausibly sit anywhere from " + money(iv.lo) + " to " + money(iv.hi) + ". That is a wide interval: more responses from the right buyers would narrow it." });
    }
  });

  var current = null;
  if (typeof opts.currentPrice === "number" && isFinite(opts.currentPrice) && opts.currentPrice > 0) {
    var p = opts.currentPrice;
    var pos = !hasRange ? "unknown" : p < pt.pmc ? "below" : p > pt.pme ? "above" : "inside";
    current = { price: p, position: pos, tooCheapShare: c.tooCheap(p), tooExpensiveShare: c.tooExpensive(p) };
    if (pos === "below") findings.push({ level: "warn", id: "below-range", text: "Your current price is below the acceptable range. " + pct(current.tooCheapShare) + " of respondents would call it so cheap they would doubt the quality." });
    if (pos === "above") findings.push({ level: "warn", id: "above-range", text: "Your current price is above the acceptable range. " + pct(current.tooExpensiveShare) + " of respondents would call it too expensive to consider." });
  }

  return {
    ok: true, n: cl.valid.length, points: pt, intervals: ci, hasRange: hasRange,
    range: hasRange ? { low: pt.pmc, high: pt.pme } : null,
    current: current, findings: findings,
    removed: cl.small ? { inconsistent: cl.inconsistent, nonPositive: cl.nonPositive, tooSmall: cl.small } : { inconsistent: cl.inconsistent, nonPositive: cl.nonPositive },
    curves: c
  };
}

// Pasted text in, as the browser tool takes it: lenient, with every skipped line listed.
function analyse(text, opts) {
  opts = opts || {};
  var parsed = parse(text);
  var cl = cleanRows(parsed.rows, parsed.lineOf);
  var base = { parsed: { rows: parsed.rows.length, unreadable: parsed.unreadable, header: parsed.header, mapping: parsed.mapping },
               removed: { inconsistent: cl.inconsistent, nonPositive: cl.nonPositive }, n: cl.valid.length,
               dropped: parsed.dropped.concat(cl.dropped).sort(function (a, b) { return a.line - b.line; }) };
  if (parsed.missing) { base.ok = false; base.error = "columns"; base.missing = parsed.missing; return base; }
  if (parsed.subHeader) base.parsed.subHeader = parsed.subHeader;
  if (cl.valid.length < MIN_RESPONSES) {
    base.ok = false;
    base.error = parsed.rows.length === 0 ? "no_rows" : "too_few";
    return base;
  }
  var r = vwRead(cl, parsed.rows.length + parsed.unreadable, parsed.unreadable, base.dropped, opts);
  r.parsed = base.parsed;
  return r;
}

/* ---------------- Gabor-Granger ---------------- */

// Wilson score interval: an honest range for a share from a small count.
function wilson(x, n, z) {
  if (n <= 0) return null;
  var p = x / n, z2 = z * z;
  var centre = (p + z2 / (2 * n)) / (1 + z2 / n);
  var half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / (1 + z2 / n);
  return { low: Math.max(0, centre - half), high: Math.min(1, centre + half) };
}

// Six decimals: enough for a price of 0.001, and no float noise or exponent in the result.
function r6(v) { return Math.round(v * 1e6) / 1e6; }

// The ladder price that earns the most: revenue, or profit when "cost" is a number. On a tie the lower price
// wins. Returns -1 when nothing earns more than zero.
function ggBest(prices, buyers, cost) {
  var best = -1, top = 0;
  for (var i = 0; i < prices.length; i++) {
    var v = (cost === null ? prices[i] : prices[i] - cost) * buyers[i];
    if (v > top) { top = v; best = i; }
  }
  return best;
}

// levels[0] = respondents who accepted no price; levels[i] = those whose highest accepted price is prices[i - 1].
function ggBuyers(levels) {
  var k = levels.length - 1, buyers = new Array(k), run = 0;
  for (var i = k; i >= 1; i--) { run += levels[i]; buyers[i - 1] = run; }
  return buyers;
}

// prices ascending and distinct; levels as above. opts: unitCost, currentPrice, money, bootstrap, seed.
function ggRead(prices, levels, opts) {
  opts = opts || {};
  var money = opts.money || plain2;
  var k = prices.length, n = levels.reduce(function (a, b) { return a + b; }, 0);
  var cost = typeof opts.unitCost === "number" ? opts.unitCost : null;
  var buyers = ggBuyers(levels);
  var rows = prices.map(function (p, i) {
    var w = wilson(buyers[i], n, Z90);
    return { price: p, buyers: buyers[i], share: buyers[i] / n, low: r6(w.low), high: r6(w.high),
      revenuePer100: r6(p * buyers[i] / n * 100), profitPer100: cost === null ? null : r6((p - cost) * buyers[i] / n * 100),
      elasticityToNext: null, revenueWins: 0, profitWins: cost === null ? null : 0 };
  });
  for (var i = 0; i < k - 1; i++) {
    var q1 = rows[i].share, q2 = rows[i + 1].share;
    if (q1 + q2 > 0) rows[i].elasticityToNext = ((q2 - q1) / ((q1 + q2) / 2)) / ((prices[i + 1] - prices[i]) / ((prices[i + 1] + prices[i]) / 2));
  }

  var iRev = ggBest(prices, buyers, null), iPro = cost === null ? -1 : ggBest(prices, buyers, cost);
  var B = opts.bootstrap || DRAWS, revWon = [], proWon = [];
  if (iRev >= 0) {
    // Resample the respondents with replacement, by the level each one answered.
    var rnd = mulberry32(opts.seed || GG_SEED), who = new Uint8Array(n), w = 0;
    levels.forEach(function (c, level) { for (var x = 0; x < c; x++) who[w++] = level; });
    for (var b = 0; b < B; b++) {
      var lv = new Array(k + 1);
      for (var z = 0; z <= k; z++) lv[z] = 0;
      for (var j = 0; j < n; j++) lv[who[Math.floor(rnd() * n)]]++;
      var bb = ggBuyers(lv), wr = ggBest(prices, bb, null);
      if (wr >= 0) { rows[wr].revenueWins++; revWon.push(prices[wr]); }
      if (cost !== null) { var wp = ggBest(prices, bb, cost); if (wp >= 0) { rows[wp].profitWins++; proWon.push(prices[wp]); } }
    }
  }
  function best(i, won, key, per) {
    if (i < 0) return null;
    won.sort(function (x, y) { return x - y; });
    var share = rows[i][key] / B;
    return { price: prices[i], per100: rows[i][per], share: rows[i].share, winShare: share, settled: share >= CLEAR_SHARE,
      low: quantile(won, 0.05), high: quantile(won, 0.95), atTop: i === k - 1, atBottom: i === 0 };
  }
  var rev = best(iRev, revWon, "revenueWins", "revenuePer100");
  var pro = cost === null ? null : best(iPro, proWon, "profitWins", "profitPer100");

  var findings = [];
  if (!rev) {
    findings.push({ level: "fix", id: "no-buyers", text: "No respondent said they would buy at any price on the ladder. Ask lower prices, and check that the people you asked are buyers." });
  } else {
    if (!rev.settled) findings.push({ level: "warn", id: "not-settled", text: money(rev.price) + " earns the most revenue in these answers, but only in " + pct(rev.winShare) + " of resamples. The best price could plausibly be anywhere from " + money(rev.low) + " to " + money(rev.high) + ": more responses would settle it." });
    if (rev.atTop) findings.push({ level: "warn", id: "top-of-ladder", text: "The highest price you asked earns the most. The ladder stopped too early: ask about prices above " + money(rev.price) + " before you treat it as the best." });
    else if (rev.atBottom) findings.push({ level: "warn", id: "bottom-of-ladder", text: "The lowest price you asked earns the most. Ask about prices below " + money(rev.price) + ": the best price may sit under the ladder." });
  }
  if (cost !== null && rev) {
    if (!pro) findings.push({ level: "fix", id: "no-profit", text: "No price on the ladder earns a profit at a cost of " + money(cost) + " a unit: every price a respondent accepted is at or below it." });
    else {
      if (pro.price !== rev.price) findings.push({ level: "info", id: "profit-differs", text: "At a cost of " + money(cost) + " a unit, " + money(pro.price) + " earns the most profit, above the " + money(rev.price) + " that earns the most revenue. Fewer buyers, but each sale keeps more." });
      if (!pro.settled && (rev.settled || pro.price !== rev.price)) findings.push({ level: "warn", id: "profit-not-settled", text: money(pro.price) + " earns the most profit in " + pct(pro.winShare) + " of resamples. The best price for profit could plausibly be anywhere from " + money(pro.low) + " to " + money(pro.high) + "." });
      if (pro.settled && !rev.settled && pro.price === rev.price) findings.push({ level: "info", id: "profit-settles", text: "With your cost of " + money(cost) + " a unit counted, " + money(pro.price) + " is settled: it earns the most profit in " + pct(pro.winShare) + " of resamples." });
      if (pro.atTop && !rev.atTop) findings.push({ level: "warn", id: "profit-top-of-ladder", text: "The highest price you asked earns the most profit. Ask about prices above " + money(pro.price) + " before you treat it as the best." });
    }
  }
  findings.push({ level: "info", id: "stated-intent", text: "The share who would buy is what respondents said, not what they did. Read the shape of the curve and where it peaks, not the share as a sales forecast." });

  // Where a price that is off the ladder falls: a respondent's true limit lies between the price they accepted
  // and the next one up, so the share is bracketed by the ladder prices either side.
  var current = null;
  if (typeof opts.currentPrice === "number" && isFinite(opts.currentPrice) && opts.currentPrice > 0) {
    var cp = opts.currentPrice, on = prices.indexOf(cp);
    if (on >= 0) current = { price: cp, onLadder: true, share: rows[on].share, shareLow: rows[on].low, shareHigh: rows[on].high,
      text: "At your price of " + money(cp) + ", " + pct(rows[on].share) + " would buy (" + pct(rows[on].low) + " to " + pct(rows[on].high) + ")." };
    else {
      var below = -1; for (var t = 0; t < k; t++) if (prices[t] < cp) below = t;
      current = { price: cp, onLadder: false, atMost: below >= 0 ? rows[below].share : 1, atLeast: below + 1 < k ? rows[below + 1].share : 0,
        lower: below >= 0 ? prices[below] : null, upper: below + 1 < k ? prices[below + 1] : null };
      current.text = "Your price of " + money(cp) + " is not on the ladder: between " + pct(current.atLeast) + " and " + pct(current.atMost) + " would buy, from the ladder prices either side.";
    }
  }
  var note = "Revenue" + (cost !== null ? " and profit are" : " is") + " per 100 respondents asked" + (cost !== null ? ", at a cost of " + money(cost) + " a unit" : "") + ". \"Most revenue in\" is the share of " + B + " resamples in which that price earned the most.";
  return { n: n, none: levels[0], unitCost: cost, rows: rows, revenue: rev, profit: pro, current: current, note: note, findings: findings };
}

/* ---------------- strict input ---------------- */

function inputError(msg, hint) { var e = new Error(msg); e.hint = hint; e.isInputError = true; return e; }
function isNum(v) { return typeof v === "number" && isFinite(v); }
// A value as the reader gave it, for an error message: text keeps its quotes, so "3" is not read as 3.
function quote(v, n) {
  var s = JSON.stringify(v);
  s = String(s === undefined ? v : s).replace(/[\u0000-\u001f\u007f]+/g, " ");
  return s.length > (n || 40) ? s.slice(0, n || 40) + "..." : s;
}
function shown(v, n) { var s = String(v).replace(/[\u0000-\u001f\u007f]+/g, " "); return s.length > (n || 40) ? s.slice(0, n || 40) + "..." : s; }
function group(v) { return Number(v).toLocaleString("en-US", { maximumFractionDigits: 8 }); }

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
// One column of amounts at one precision: as many decimals as the amount that needs the most, and at least
// "least". So $2,552 and $3,405.50 print as $2,552.00 and $3,405.50, and 0.3 beside 0.375 prints as 0.300.
function fixedFor(values, currency, least) {
  var d = least || 0;
  values.forEach(function (v) { if (v !== null && isFinite(v)) { var t = number(v), dot = t.indexOf("."); if (dot >= 0) d = Math.max(d, t.length - dot - 1); } });
  var code = /^[A-Za-z]+$/.test(currency);
  return function (v) { return (v < 0 ? "\u2212" : "") + (code ? currency + " " : currency) + Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }); };
}
// The prices read off the Van Westendorp curves, with their intervals: one precision for all of them.
function estimateIn(vw, currency) {
  var all = [];
  ["pmc", "opp", "ipp", "pme"].forEach(function (k) { all.push(vw.points[k], vw.intervals[k].lo, vw.intervals[k].hi); });
  return fixedFor(all, currency, 2);
}

var FIELDS = ["product", "unit", "currency", "currentPrice", "unitCost", "vanWestendorp", "gaborGranger"];
var VW_FIELDS = ["responses", "csv"];
var GG_FIELDS = ["prices", "highestAccepted", "buyers", "asked"];
var ROW_ORDER = "too cheap, a bargain, getting expensive, too expensive";

function onlyFields(obj, allowed, where) {
  Object.keys(obj).forEach(function (k) {
    if (allowed.indexOf(k) < 0) throw inputError('Unknown field "' + shown(k, 60) + '"' + (where ? " in " + where : "") + ".", "Allowed: " + allowed.join(", ") + ".");
  });
}
function label(cfg, k) {
  var v = cfg[k];
  if (v === undefined || v === null) return null;
  if (typeof v !== "string" || !v.trim()) throw inputError('"' + k + '" must be text (got ' + quote(v) + ").");
  if (/[\r\n\u0000-\u001f\u007f]/.test(v)) throw inputError('"' + k + '" must be one line.');
  if (v.trim().length > LABEL_MAX) throw inputError('"' + k + '" is ' + v.trim().length + " characters; keep it to " + LABEL_MAX + ".");
  return v.trim();
}
function price(v, name, hint, zeroOk) {
  if (!isNum(v)) throw inputError(name + " must be a number (got " + quote(v) + ").", hint);
  if (v < 0 || (v === 0 && !zeroOk)) throw inputError(name + " must be " + (zeroOk ? "0 or more" : "above 0") + " (got " + quote(v) + ").", hint);
  if (v !== 0 && v < MIN_PRICE) throw inputError(name + " is under " + MIN_PRICE + ", the smallest price this engine reads (got " + quote(v) + ").", "Price a larger unit: 1,000 tasks in place of one task.");
  if (v > MAX_PRICE) throw inputError(name + " is above " + group(MAX_PRICE) + ", the largest price this engine reads (got " + quote(v) + ").", hint);
  return v;
}

function normalise(cfg) {
  if (!cfg || typeof cfg !== "object" || Array.isArray(cfg)) throw inputError("The config must be a JSON object.", 'Give "vanWestendorp", "gaborGranger" or both.');
  onlyFields(cfg, FIELDS, "");
  var out = { product: label(cfg, "product"), unit: label(cfg, "unit"), currency: "$", currentPrice: null, unitCost: null, vw: null, gg: null };
  if (cfg.currency !== undefined && cfg.currency !== null) {
    if (typeof cfg.currency !== "string" || !/^[^\s0-9<>&"'\\\u0000-\u001f\u007f]{0,4}$/.test(cfg.currency)) throw inputError('"currency" must be a symbol such as $ or a code such as EUR: up to 4 characters, with no digits, spaces or markup (got ' + quote(cfg.currency) + ").", 'Give "" to print amounts with no symbol.');
    out.currency = cfg.currency;
  }
  if (cfg.currentPrice !== undefined && cfg.currentPrice !== null) out.currentPrice = price(cfg.currentPrice, '"currentPrice"', "Your price today, in the survey's currency and for the same unit.");
  if (cfg.vanWestendorp === undefined && cfg.gaborGranger === undefined) throw inputError("No survey answers.", 'Give "vanWestendorp", "gaborGranger" or both. See --help.');

  if (cfg.vanWestendorp !== undefined) {
    var v = cfg.vanWestendorp;
    if (!v || typeof v !== "object" || Array.isArray(v)) throw inputError('"vanWestendorp" must be an object with "responses" or "csv".');
    onlyFields(v, VW_FIELDS, '"vanWestendorp"');
    if ((v.responses === undefined) === (v.csv === undefined)) throw inputError('"vanWestendorp" needs one of "responses" or "csv"' + (v.responses !== undefined ? ", not both." : "."));
    var rows = [], lineOf = null, given, where = "row";
    if (v.responses !== undefined) {
      if (!Array.isArray(v.responses)) throw inputError('"vanWestendorp.responses" must be a list of rows, one per respondent.', "Each row is four prices: " + ROW_ORDER + ".");
      if (v.responses.length > MAX_ROWS) throw inputError('"vanWestendorp.responses" has ' + group(v.responses.length) + " rows; this engine reads up to " + group(MAX_ROWS) + ".", "Give a random sample of the rows.");
      v.responses.forEach(function (r, i) {
        var name = '"vanWestendorp.responses[' + i + ']"';
        if (!Array.isArray(r) || r.length !== 4) throw inputError(name + " must be four prices (got " + quote(r) + ").", "In this order: " + ROW_ORDER + ".");
        r.forEach(function (x) {
          if (!isNum(x)) throw inputError(name + " holds " + quote(x) + ", which is not a number.", "Leave a respondent out if an answer is missing.");
          if (Math.abs(x) > MAX_PRICE) throw inputError(name + " holds a price above " + group(MAX_PRICE) + " (got " + quote(x) + ").");
        });
        rows.push({ tooCheap: r[0], cheap: r[1], expensive: r[2], tooExpensive: r[3] });
      });
      given = rows.length;
    } else {
      if (typeof v.csv !== "string" || !v.csv.trim()) throw inputError('"vanWestendorp.csv" must be the answers as text.', "A header row naming the four columns, then one line per respondent.");
      var parsed = parse(v.csv);
      if (parsed.missing) throw inputError('"vanWestendorp.csv" has more than four columns and its header does not name all four questions.', "Not found or found twice: " + parsed.missing.map(function (m) { return m.key; }).join(", ") + ". Name the columns too cheap, bargain, getting expensive and too expensive.");
      if (parsed.unreadable) throw inputError('"vanWestendorp.csv" line ' + parsed.dropped[0].line + " cannot be read as four numbers.", parsed.unreadable > 1 ? parsed.unreadable + " lines cannot be read. Remove them, or leave those respondents out." : "Remove it, or leave that respondent out.");
      if (parsed.rows.length > MAX_ROWS) throw inputError('"vanWestendorp.csv" has ' + group(parsed.rows.length) + " rows; this engine reads up to " + group(MAX_ROWS) + ".", "Give a random sample of the rows.");
      parsed.rows.forEach(function (r, i) { KEYS.forEach(function (k) { if (Math.abs(r[k]) > MAX_PRICE) throw inputError('"vanWestendorp.csv" line ' + parsed.lineOf[i] + " holds a price above " + group(MAX_PRICE) + "."); }); });
      rows = parsed.rows; lineOf = parsed.lineOf; given = rows.length; where = "line";
    }
    var cl = cleanRows(rows, lineOf, MIN_PRICE);
    if (cl.valid.length < MIN_RESPONSES) throw inputError("Van Westendorp: " + cl.valid.length + " usable response" + (cl.valid.length === 1 ? "" : "s") + " of " + given + " given; at least " + MIN_RESPONSES + " are needed.",
      cl.small && cl.small >= given - cl.valid.length - cl.small ? cl.small + " left out for a price under " + MIN_PRICE + ", the smallest this engine reads. Price a larger unit: 1,000 tasks in place of one task."
        : given - cl.valid.length ? (given - cl.valid.length) + " left out for prices that are out of order, zero or negative. Each row is " + ROW_ORDER + "." : "Ask more buyers before reading a range.");
    out.vw = { cl: cl, given: given, where: where };
  }

  if (cfg.gaborGranger !== undefined) {
    var g = cfg.gaborGranger;
    if (!g || typeof g !== "object" || Array.isArray(g)) throw inputError('"gaborGranger" must be an object with "prices" and the answers.');
    onlyFields(g, GG_FIELDS, '"gaborGranger"');
    if (!Array.isArray(g.prices)) throw inputError('"gaborGranger.prices" must be the list of prices on your ladder.');
    if (g.prices.length < MIN_PRICES || g.prices.length > MAX_PRICES) throw inputError('"gaborGranger.prices" needs ' + MIN_PRICES + " to " + MAX_PRICES + " prices (got " + g.prices.length + ").");
    g.prices.forEach(function (p, i) { price(p, '"gaborGranger.prices[' + i + ']"'); });
    var order = g.prices.map(function (p, i) { return i; }).sort(function (a, b) { return g.prices[a] - g.prices[b]; });
    var prices = order.map(function (i) { return g.prices[i]; });
    for (var d = 1; d < prices.length; d++) if (prices[d] === prices[d - 1]) throw inputError('"gaborGranger.prices" lists ' + group(prices[d]) + " twice.", "Each price on the ladder is given once.");
    var hasMax = g.highestAccepted !== undefined, hasBuyers = g.buyers !== undefined;
    if (hasMax === hasBuyers) throw inputError('"gaborGranger" needs one of "highestAccepted" or "buyers"' + (hasMax ? ", not both." : "."), '"highestAccepted" is one price per respondent; "buyers" is a count for each price, with "asked".');
    var levels = prices.map(function () { return 0; }); levels.unshift(0);
    if (hasMax) {
      if (g.asked !== undefined) throw inputError('"gaborGranger.asked" goes with "buyers". With "highestAccepted", every entry is one respondent.');
      if (!Array.isArray(g.highestAccepted)) throw inputError('"gaborGranger.highestAccepted" must be a list, one price per respondent.', "0 for a respondent who accepted none of the prices.");
      if (g.highestAccepted.length > MAX_ASKED) throw inputError('"gaborGranger.highestAccepted" has ' + group(g.highestAccepted.length) + " entries; this engine reads up to " + group(MAX_ASKED) + ".");
      g.highestAccepted.forEach(function (x, i) {
        var name = '"gaborGranger.highestAccepted[' + i + ']"';
        if (!isNum(x)) throw inputError(name + " must be a number (got " + quote(x) + ").", "0 for a respondent who accepted none of the prices.");
        var at = x === 0 ? 0 : prices.indexOf(x) + 1;
        if (x !== 0 && at === 0) throw inputError(name + " is " + quote(x) + ", which is not a price on the ladder.", "Give the highest of " + prices.map(group).join(", ") + " the respondent accepted, or 0 for none.");
        levels[at]++;
      });
    } else {
      if (!Array.isArray(g.buyers) || g.buyers.length !== g.prices.length) throw inputError('"gaborGranger.buyers" must be one count for each of the ' + g.prices.length + " prices, in the same order.");
      if (g.asked === undefined) throw inputError('"gaborGranger.asked" is needed with "buyers": the number of respondents asked.');
      if (!isNum(g.asked) || g.asked !== Math.floor(g.asked) || g.asked < 1) throw inputError('"gaborGranger.asked" must be the whole number of respondents asked (got ' + quote(g.asked) + ").");
      if (g.asked > MAX_ASKED) throw inputError('"gaborGranger.asked" is ' + group(g.asked) + "; this engine reads up to " + group(MAX_ASKED) + ".");
      var buyers = order.map(function (i) { return g.buyers[i]; });
      buyers.forEach(function (x, i) {
        var name = '"gaborGranger.buyers[' + order[i] + ']"';
        if (!isNum(x) || x !== Math.floor(x) || x < 0) throw inputError(name + " must be a whole number of respondents, 0 or more (got " + quote(x) + ").");
        if (x > g.asked) throw inputError(name + " is " + group(x) + ", more than the " + group(g.asked) + " asked.");
        if (i > 0 && x > buyers[i - 1]) throw inputError('"gaborGranger.buyers" has ' + group(x) + " buyers at " + group(prices[i]) + " and " + group(buyers[i - 1]) + " at the lower price of " + group(prices[i - 1]) + ".",
          "On a price ladder a respondent who accepts a price accepts every lower one, so the count cannot rise with price. If each price was shown to a different group, that is a monadic test, which this engine does not read.");
      });
      levels[0] = g.asked - buyers[0];
      for (var b = 0; b < buyers.length; b++) levels[b + 1] = buyers[b] - (b + 1 < buyers.length ? buyers[b + 1] : 0);
    }
    var asked = levels.reduce(function (a, b) { return a + b; }, 0);
    if (asked < MIN_RESPONSES) throw inputError("Gabor-Granger: " + asked + " respondent" + (asked === 1 ? "" : "s") + "; at least " + MIN_RESPONSES + " are needed.", "Ask more buyers before reading a demand curve.");
    out.gg = { prices: prices, levels: levels };
  }

  if (cfg.unitCost !== undefined && cfg.unitCost !== null) {
    if (!out.gg) throw inputError('"unitCost" is read with "gaborGranger", to find the price that earns the most profit.', "Leave it out, or add the ladder answers.");
    out.unitCost = price(cfg.unitCost, '"unitCost"', "Your cost to serve one unit, in the survey's currency.", true);
  }
  return out;
}

/* ---------------- the result ---------------- */

var POINTS = [["pmc", "Marginal cheapness (bottom of the range)"], ["opp", "Optimal price point"], ["ipp", "Indifference price point"], ["pme", "Marginal expensiveness (top of the range)"]];
var LEVELS = { clear: "Usable", check: "Usable, with cautions", fix: "Not usable yet" };

// The two surveys together: is the price that earns the most one that buyers call acceptable? "vw" needs
// hasRange and range, "gg" the ladder reading; money prints a ladder price and est a price read off a curve.
function together(vw, gg, money, est) {
  if (!vw || !gg || !gg.revenue) return null;
  var t = { revenue: null, profit: null, text: [] };
  var place = function (p) { return !vw.hasRange ? "no-range" : p < vw.range.low ? "below" : p > vw.range.high ? "above" : "inside"; };
  var say = function (what, p, pos) {
    if (pos === "no-range") return "The Van Westendorp answers give no acceptable range to set " + money(p) + " against.";
    var range = "the acceptable range of " + est(vw.range.low) + " to " + est(vw.range.high);
    return "The price that earns the most " + what + ", " + money(p) + ", sits " + (pos === "inside" ? "inside " + range + "." : pos === "below" ? "below " + range + ". Below the range, more respondents call a price too cheap to trust than say it is not cheap." : "above " + range + ". Above the range, more respondents call a price too expensive than say it is not expensive.");
  };
  t.revenue = place(gg.revenue.price); t.text.push(say("revenue", gg.revenue.price, t.revenue));
  if (gg.profit && gg.profit.price !== gg.revenue.price) { t.profit = place(gg.profit.price); if (vw.hasRange) t.text.push(say("profit", gg.profit.price, t.profit)); }
  else if (gg.profit) t.profit = t.revenue;
  t.text.push("This holds only if both surveys described the same product at the same unit.");
  return t;
}

function run(cfg) {
  var s = normalise(cfg);
  var money = moneyIn(s.currency), est = money;   // est: a price read off a curve, set once the curves are read
  var per = s.unit ? " a " + s.unit.replace(/^(?:per|a|an)\s+/i, "") : "";
  var res = { product: s.product, unit: s.unit, currency: s.currency, currentPrice: s.currentPrice, vanWestendorp: null, gaborGranger: null, together: null };

  if (s.vw) {
    var v = vwRead(s.vw.cl, s.vw.given, 0, s.vw.cl.dropped, { currentPrice: s.currentPrice === null ? undefined : s.currentPrice, moneyFor: function (read) { est = estimateIn(read, s.currency); return est; }, where: s.vw.where });
    res.vanWestendorp = {
      n: v.n, given: s.vw.given, removed: v.removed, dropped: s.vw.cl.dropped.map(function (d) { var o = { reason: d.reason }; o[s.vw.where] = d.line; return o; }),
      points: v.points, intervals: v.intervals, hasRange: v.hasRange, range: v.range, current: v.current, findings: v.findings
    };
  }
  if (s.gg) {
    res.gaborGranger = ggRead(s.gg.prices, s.gg.levels, { unitCost: s.unitCost === null ? undefined : s.unitCost, currentPrice: s.currentPrice === null ? undefined : s.currentPrice, money: money });
  }

  var vw = res.vanWestendorp, gg = res.gaborGranger;
  res.together = together(vw, gg, money, est);

  // Verdict: AAJ's reading of whether the answers can carry a pricing decision.
  var all = (vw ? vw.findings : []).concat(gg ? gg.findings : []);
  var outside = res.together && (res.together.revenue === "below" || res.together.revenue === "above");
  var level = all.some(function (f) { return f.level === "fix"; }) ? "fix" : all.some(function (f) { return f.level === "warn"; }) || outside ? "check" : "clear";
  var head = [];
  if (vw) head.push(vw.hasRange ? "Buyers accept " + est(vw.range.low) + " to " + est(vw.range.high) + per + " (Van Westendorp, " + vw.n + " answers)." : "The Van Westendorp answers give no acceptable range (" + vw.n + " answers).");
  if (gg) head.push(gg.revenue ? money(gg.revenue.price) + per + " earns the most revenue on the ladder" + (gg.revenue.settled ? "" : ", though not by a settled margin") + " (Gabor-Granger, " + gg.n + " asked)." : "No respondent would buy at any price on the ladder (Gabor-Granger, " + gg.n + " asked).");
  res.verdict = { level: level, label: LEVELS[level], text: head.join(" "), basis: "AAJ's view of whether these answers can carry a pricing decision. The range and the prices are the methods' own." };
  res.limits = [
    "Both methods measure what people say about a price, not what they pay.",
    "The answers describe one product, as you described it, for the people you asked. In B2B, ask the person who signs.",
    "A range or a best price is an input to the pricing decision. What you charge per, and how you package it, is a separate question."
  ];
  return res;
}

/* ---------------- the printout ---------------- */

function pad(s, w) { s = String(s); while (s.length < w) s += " "; return s; }
function lpad(s, w) { s = String(s); while (s.length < w) s = " " + s; return s; }
function table(head, rows) {
  var w = head.map(function (h, i) { return Math.max(h.length, Math.max.apply(null, rows.map(function (r) { return String(r[i]).length; }).concat([0]))); });
  var line = function (r) { return "  " + r.map(function (c, i) { return i === 0 ? pad(c, w[i]) : lpad(c, w[i]); }).join("   ").replace(/\s+$/, ""); };
  return [line(head), "  " + w.map(function (x) { return new Array(x + 1).join("-"); }).join("   ")].concat(rows.map(line));
}
function lines(text, indent) {
  var words = String(text).split(/\s+/), out = [], cur = "";
  words.forEach(function (w) { if (cur && (cur + " " + w).length > 92) { out.push(cur); cur = w; } else cur = cur ? cur + " " + w : w; });
  if (cur) out.push(cur);
  return out.map(function (l) { return indent + l; });
}
function wrap(text, indent) { return lines(text, indent + "  ").map(function (l, i) { return i === 0 ? indent + "- " + l.slice(indent.length + 2) : l; }); }
function signed(v) { return (v < 0 ? "\u2212" : "") + Math.abs(v).toFixed(2); }

function render(r) {
  var money = moneyIn(r.currency), est = r.vanWestendorp ? estimateIn(r.vanWestendorp, r.currency) : money, out = [];
  out.push("AAJ willingness to pay");
  out.push("------------------------------------------------------------------");
  if (r.product || r.unit) out.push("  " + (r.product || "Prices") + (r.unit ? " (one " + r.unit.replace(/^(?:per|a|an|one)\s+/i, "") + ")" : ""));
  out = out.concat(lines(r.verdict.label + ": " + r.verdict.text, "  "));
  out = out.concat(lines("(" + r.verdict.basis + ")", "  "));

  var vw = r.vanWestendorp;
  if (vw) {
    out.push("");
    out.push("Van Westendorp: " + (vw.hasRange ? "the acceptable range is " + est(vw.range.low) + " to " + est(vw.range.high) : "no acceptable range") + " (" + vw.n + " of " + vw.given + " answers used)");
    out = out.concat(table(["Point", "Price", "90% interval"], POINTS.map(function (p) {
      var v = vw.points[p[0]], iv = vw.intervals[p[0]];
      return [p[1], v === null ? "none" : est(v), v === null || iv.lo === null ? "none" : est(iv.lo) + " to " + est(iv.hi)];
    })));
    if (vw.current) {
      var c = vw.current;
      out = out.concat(lines("Your price of " + money(c.price) + (c.position === "unknown" ? " has no range to sit in" : " sits " + c.position + " the range") + ": " + pct(c.tooCheapShare) + " call it too cheap to trust, " + pct(c.tooExpensiveShare) + " too expensive to consider.", "  "));
    }
    vw.findings.forEach(function (f) { if (f.id !== "below-range" && f.id !== "above-range") out = out.concat(wrap(f.text, "  ")); });
  }

  var gg = r.gaborGranger;
  if (gg) {
    out.push("");
    out.push("Gabor-Granger: " + (gg.revenue ? money(gg.revenue.price) + " earns the most revenue" : "no price earns revenue") + " (" + gg.n + " asked, " + gg.none + " accepted no price)");
    var cost = gg.unitCost !== null, head = ["Price", "Would buy", "90% interval", "Revenue per 100", "Most revenue in"];
    if (cost) head.push("Profit per 100", "Most profit in");
    head.push("Elasticity to next");
    var ladder = fixedFor(gg.rows.map(function (x) { return x.price; }), r.currency);
    var revenue = fixedFor(gg.rows.map(function (x) { return x.revenuePer100; }), r.currency);
    var profit = cost ? fixedFor(gg.rows.map(function (x) { return x.profitPer100; }), r.currency) : null;
    out = out.concat(table(head, gg.rows.map(function (x) {
      var row = [ladder(x.price), pct(x.share), pct(x.low) + " to " + pct(x.high), revenue(x.revenuePer100), gg.revenue ? pct(x.revenueWins / DRAWS) : "none"];
      if (cost) row.push(profit(x.profitPer100), gg.revenue ? pct(x.profitWins / DRAWS) : "none");
      row.push(x.elasticityToNext === null ? "" : signed(x.elasticityToNext));
      return row;
    })));
    out = out.concat(lines(gg.note, "  "));
    if (gg.current) out = out.concat(lines(gg.current.text, "  "));
    gg.findings.forEach(function (f) { out = out.concat(wrap(f.text, "  ")); });
  }

  if (r.together) {
    out.push("");
    out.push("Together");
    r.together.text.forEach(function (t) { out = out.concat(wrap(t, "  ")); });
  }
  out.push("");
  out.push("Limits");
  r.limits.forEach(function (t) { out = out.concat(wrap(t, "  ")); });
  out.push("");
  out.push("Methods: P. van Westendorp, ESOMAR Congress, 1976; A. Gabor and C. W. J. Granger, Economica, 1966.");
  return out.join("\n");
}

/* ---------------- sample data ---------------- */

// Synthetic responses for trying the tool. Not a real survey.
function sampleCsv(n, seed) {
  var rnd = mulberry32(seed || 7), rows = ["too_cheap,bargain,getting_expensive,too_expensive"];
  function gauss() { var u = 1 - rnd(), v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
  function round5(x) { return Math.max(1, Math.round(x / 5) * 5); }
  for (var i = 0; i < (n || 120); i++) {
    var anchor = 60 * Math.exp(0.35 * gauss());
    var tc = round5(anchor * (0.35 + 0.1 * rnd())), ch = round5(anchor * (0.6 + 0.1 * rnd()));
    var ex = round5(anchor * (1.0 + 0.15 * rnd())), te = round5(anchor * (1.45 + 0.3 * rnd()));
    if (i % 23 === 5) { var t = ch; ch = ex; ex = t; } // a few careless answers, to show the cleaning
    rows.push([tc, ch, ex, te].join(","));
  }
  return rows.join("\n");
}

// Example Co. is fictional. The Van Westendorp answers are the browser tool's synthetic sample; the ladder
// counts are invented to go with them.
var SAMPLE_LADDER = { prices: [29, 49, 59, 79, 99], buyers: [176, 139, 118, 71, 38], asked: 200 };
function demo() {
  return { product: "Example Co. Team plan", unit: "seat a month", currentPrice: 49, unitCost: 12,
    vanWestendorp: { csv: sampleCsv(120, 7) }, gaborGranger: { prices: SAMPLE_LADDER.prices.slice(), buyers: SAMPLE_LADDER.buyers.slice(), asked: SAMPLE_LADDER.asked } };
}

/* aaj:core:end */

/* ─────────────────────────── cli ─────────────────────────── */

// The result without the curve functions, for --json.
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
    if (odd.length) throw inputError(odd[0].trim() ? 'Unrecognised argument "' + shown(odd[0], 40) + '".' : 'The argument is empty.', 'Give your answers as one JSON argument.');
    const asJson = argv.includes('--json');
    let cfg;
    if (inputs === 0 || argv.includes('--demo')) {
      cfg = demo();
      if (!asJson) console.log('(' + (argv.includes('--demo') ? 'demo' : 'no answers, so a demo') + ': Example Co., a fictional company, with invented answers)\n');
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

module.exports = { run, render, normalise, demo, together, estimateIn, parse, cleanRows, curvesFor, cross, points, bootstrap, analyse, vwRead, ggRead, ggBest, ggBuyers, wilson,
  sampleCsv, mulberry32, quantile, number, moneyIn, fixedFor, MIN_RESPONSES, WIDE_INTERVAL, CLEAR_SHARE, DRAWS, VW_SEED, GG_SEED, Z90, MAX_ROWS, MAX_ASKED, MAX_PRICES, MAX_PRICE,
  LABEL, FIELDS, VW_FIELDS, GG_FIELDS, SAMPLE_LADDER, MIN_PRICE };
