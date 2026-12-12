#!/usr/bin/env node
/*
 * AAJ Cohort Retention Curves: engine
 * Part of the "cohort-retention-curves" Agent Skill.
 *
 * Builds the average retention curve from cohorts of different ages, says
 * whether and where it levels off, and compares newer cohorts with older ones.
 * The free browser tool (aajconsult.com/tools/cohort-retention-curve-builder)
 * runs this same code.
 *
 * USAGE
 *   node cohort-curve.js                    # demo (Example Co., invented numbers)
 *   node cohort-curve.js '<json-config>'    # your own
 *   node cohort-curve.js --input=config.json
 *   node cohort-curve.js --help
 *   One input a run: the demo, a file or one JSON argument.
 *
 * CONFIG (JSON): the data as ONE of: cohorts, table, customers, events or log.
 *
 *   {
 *     "label": "Example Co., customers by signup month",  // optional
 *     "measure": "customers",        // "customers" (default) or "revenue"
 *     "period": "month",             // "month" (default), "week" or "quarter": labels for cohorts and
 *                                    //   tables; for events and log, how rows are grouped
 *     "unit": "count",               // "count" (default) or "percent" of the starting cohort
 *     "flatPts": 2,                  // optional: levels off when each later period moves less
 *                                    //   than this many points of the starting cohort (tool rule)
 *     "comparePeriod": 6,            // optional: the period for newer vs older (else chosen for you)
 *
 *     "cohorts": [                   // (a) one entry per cohort, OLDEST FIRST
 *       { "label": "2026-01", "values": [120, 84, 70, 66] },   // period 0 = starting size
 *       { "label": "2026-02", "values": [95, 70, 57] },        // stop where the cohort stops:
 *       { "label": "2026-03", "values": [140, 101] }           //   no blanks for periods not reached
 *     ],
 *     // with "unit": "percent", period 0 is 100 and each cohort may give "size" (all or none)
 *
 *     // or (b) "table": the same table as text, as pasted into the browser tool:
 *     //   "cohort,month 0,month 1,month 2\n2026-01,120,84,70\n2026-02,95,70"
 *
 *     // or (c) one row per customer, turned into monthly cohorts:
 *     //   "customers": [ { "id": "C-1", "start": "2026-01-14", "end": null },
 *     //                  { "id": "C-2", "start": "2026-01-20", "end": "2026-04-02" } ],
 *     //   "asOf": "2026-04-30"         // optional: defaults to the latest date given
 *
 *     // or (d) one row per payment or activity, from a billing or product export:
 *     //   "events": [ { "customer": "C-1", "date": "2026-01-14", "amount": 29 },
 *     //               { "customer": "C-1", "date": "2026-02-14", "amount": 29 } ],
 *     //   "amount" is needed for "measure": "revenue" and must be 0 or more.
 *     // or (e) "log": the same rows as text, with a header the reader knows
 *     //   (customer, date, amount, and an optional status), as exported:
 *     //   "customer_id,paid_date,amount,status\nC-1,2026-01-14,29,paid\n..."
 *     //   A customer's cohort is the period of their first row. A customer counts in period k
 *     //   when they have a row in it; revenue in period k is the sum of their amounts. Rows
 *     //   with a status such as failed, refunded, void or pending are left out. Only periods
 *     //   that have ended by "asOf" count; rows after it are left out. Both are reported.
 *     //   "asOf": "2026-11-30"         // optional: defaults to the latest date given
 *   }
 *
 * OUTPUT also gives the average at months 1, 3, 6 and 12 when the data reaches them
 * ("milestones"), and each cohort's retention as a share of its start ("matrix").
 * It also splits each period into the cohort that started in it and the cohorts before it
 * ("layers"): the total, the two parts, the share from earlier cohorts and their change against
 * the period before. A customer list or a log is placed on its calendar; a table must be a
 * staircase (each cohort one period shorter than the one before), and is split up to its
 * newest cohort's period. Percentages without sizes are not split.
 *
 * STRICT INPUTS
 *   Unknown fields, non-numbers, negative values, a later period larger than
 *   the cohort (for customers), a blank followed by more numbers, unreadable
 *   dates, an end before a start, a log row with no customer, a negative
 *   amount (a refund): each stops with an error naming the field.
 *   The browser tool reads pasted text leniently and lists what it skipped;
 *   this engine refuses it instead.
 *
 * LIMITS
 *   Up to 600 cohorts of up to 600 later periods each. Counts and amounts up to
 *   1,000,000,000,000. Dates in the years 1900 to 2199. A label is one line of up to
 *   120 characters. Data past a limit stops with an error that says which.
 *
 * METHOD
 *   Average curve, chained over the cohorts that reached both periods:
 *     S(0) = 1;  S(k) = S(k-1) x sum v_c(k) / sum v_c(k-1)
 *   For customer counts this is the product-limit estimator for grouped data
 *   (E. L. Kaplan and P. Meier, "Nonparametric estimation from incomplete
 *   observations", Journal of the American Statistical Association 53, 1958).
 *   95% band for customer counts: Greenwood's variance (M. Greenwood, "The
 *   natural duration of cancer", Reports on Public Health and Medical Subjects
 *   33, 1926). Newer vs older: pooled two-proportion z-test (NIST/SEMATECH
 *   e-Handbook of Statistical Methods, 7.3.3), p-value from Abramowitz and
 *   Stegun 26.2.17.
 *
 * TOOL RULES (AAJ's choices, not benchmarks)
 *   MIN_COHORTS = 3     a period is reliable when at least 3 cohorts reached it
 *   FLAT_PTS = 2        levels off from period F when every later reliable period
 *                       moves less than 2 points of the starting cohort, up or down
 *   FLAT_MIN_AFTER = 2  judged over at least 2 later periods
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
/*
 * AAJ Cohort Retention Curve Builder: engine.
 *
 * Input is either a cohort table (one row per cohort, one column per period,
 * counts or percentages) or one row per customer with a start and an end date,
 * which is turned into monthly cohorts.
 *
 * The average curve is chained, period by period, using only the cohorts that
 * have reached both periods:
 *     S(0) = 1
 *     S(k) = S(k-1) * sum_c v_c(k) / sum_c v_c(k-1)   over cohorts observed at k
 * For customer counts this is the product-limit estimator for grouped data
 * (E. L. Kaplan and P. Meier, "Nonparametric estimation from incomplete
 * observations", JASA 53, 1958), so young cohorts do not drag the later part
 * of the curve down just because they have not got there yet. The 95% band
 * for customer counts uses Greenwood's variance (M. Greenwood, "The natural
 * duration of cancer", Reports on Public Health and Medical Subjects 33, 1926).
 *
 * Tool rules, labelled as such on the page (AAJ's choices, not benchmarks):
 *   MIN_COHORTS     a period is "reliable" when at least 3 cohorts have reached it
 *   FLAT_PTS        the curve has levelled off from period F when every later
 *                   reliable period moves less than 2 percentage points of the
 *                   starting cohort, up or down (user can change it; FLAT_PTS_DEFAULT)
 *   FLAT_MIN_AFTER  judged over at least 2 later periods
 *
 * Newer against older cohorts: a pooled two-proportion z-test (NIST/SEMATECH
 * e-Handbook of Statistical Methods, section 7.3.3), with the normal tail from
 * M. Abramowitz and I. A. Stegun, Handbook of Mathematical Functions (1964),
 * formula 26.2.17.
 */

var MIN_COHORTS = 3;
var FLAT_PTS_DEFAULT = 2;
var FLAT_MIN_AFTER = 2;
var Z95 = 1.959964;
var MILESTONES = [1, 3, 6, 12];   // the periods the summary always reports, when the data reaches them
var MAX_PERIODS = 600;            // the most cohorts, and the most periods in one cohort, the tool reads: 50 years of months
var MAX_FIGURE = 1e12;            // the largest count or amount the tool reads
var MAX_RATE = 1e6;               // retention past a million times the start is a slip in the data, not a curve
var LABEL_MAX = 120;              // a label is one line of up to this many characters
var YEAR_MIN = 1900, YEAR_MAX = 2199;   // dates outside these years are not read
var EPS = 1e-9;

/* ---------------- small helpers ---------------- */

function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; var t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

var NUM_RE = /^[-+]?[$€£¥₹]?\s*(\d{1,3}(,\d{3})+|\d+)?(\.\d+)?\s*%?$/;
function num(s) {
  if (s === undefined || s === null) return NaN;
  var t = String(s).trim().replace(/^"|"$/g, "").trim();
  if (!t || !NUM_RE.test(t) || !/\d/.test(t)) return NaN;
  return parseFloat(t.replace(/[$€£¥₹,%\s+]/g, ""));
}
function isBlank(s) { var t = String(s === undefined ? "" : s).trim().replace(/^"|"$/g, "").trim(); return t === "" || t === "-" || t === "–" || /^n\/?a$/i.test(t); }

function splitRow(line, delim) {
  if (delim === "ws") return line.trim().split(/\s{2,}|\t/);
  if (delim !== ",") return line.split(delim);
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
function detectDelim(lines) {
  var s = lines.slice(0, 5).join("\n");
  if (s.indexOf("\t") >= 0) return "\t";
  if (s.indexOf(";") >= 0 && s.indexOf(",") < 0) return ";";
  if (s.indexOf(",") >= 0) return ",";
  return "ws";
}
function lines(text) { return String(text || "").replace(/\r\n?/g, "\n").split("\n").filter(function (l) { return l.trim() !== ""; }); }

/* ---------------- cohort table ---------------- */

// unit: "count" (period 0 is the cohort's starting size) or "percent" (of the
// starting cohort). A header is optional; a column headed size / customers /
// users / accounts / starting / n gives each cohort's size.
function parseTable(text, opts) {
  opts = opts || {};
  var unit = opts.unit === "percent" ? "percent" : "count";
  var L = lines(text), out = { cohorts: [], skipped: 0, gaps: 0, overSize: 0, hasSize: false, firstPeriod: 0, unit: unit };
  if (!L.length) return out;
  var delim = detectDelim(L), rows = L.map(function (l) { return splitRow(l, delim); });
  var head = null;
  var first = rows[0], numericAfterFirst = first.slice(1).filter(function (c) { return !isNaN(num(c)); }).length;
  if (first.length > 1 && numericAfterFirst < (first.length - 1) / 2) { head = first; rows = rows.slice(1); }
  var sizeCol = -1, periodStart = 1;
  if (head) {
    for (var h = 1; h < head.length; h++) {
      if (/^\s*"?\s*(cohort\s*size|size|customers|users|accounts|starting|start(ing)?\s*(count|size)|new(\s*customers)?|n)\s*"?\s*$/i.test(head[h])) { sizeCol = h; break; }
    }
    periodStart = sizeCol === 1 ? 2 : 1;
    var m = String(head[periodStart] || "").match(/(\d+)/);
    out.firstPeriod = m ? parseInt(m[1], 10) : 0;
    if (out.firstPeriod > 1) out.firstPeriod = 0;
  }
  out.hasSize = sizeCol > 0;
  rows.forEach(function (r, i) {
    var labelNumeric = !isNaN(num(r[0])) && !/[-\/]/.test(String(r[0]).trim().replace(/^-/, ""));
    var label, cells;
    if (labelNumeric && !head) { label = "Cohort " + (i + 1); cells = r; }
    else { label = clean(String(r[0]).trim().replace(/^"|"$/g, "")) || "Cohort " + (i + 1); cells = r.slice(periodStart); }
    var size = sizeCol > 0 ? num(r[sizeCol]) : NaN;
    var vals = [];
    for (var j = 0; j < cells.length; j++) {
      if (isBlank(cells[j])) {
        var rest = cells.slice(j + 1).some(function (c) { return !isBlank(c); });
        if (rest) out.gaps++;
        break;
      }
      var v = num(cells[j]);
      if (isNaN(v)) { vals = null; break; }
      vals.push(v);
    }
    if (!vals || !vals.length) { out.skipped++; return; }
    // period numbering: when the first period column is period 1, period 0 is the size
    if (out.firstPeriod === 1) {
      if (isNaN(size)) { out.skipped++; return; }
      vals.unshift(unit === "percent" ? 100 : size);
    }
    var weighted = true, overStated = false;
    if (unit === "percent") {
      if (isNaN(size) || size <= 0) { weighted = false; size = 100; }
      var base = vals[0] > 0 ? vals[0] : 100;
      vals = vals.map(function (p) { return p / base * size; });
    } else {
      if (isNaN(size)) size = vals[0];
      else if (vals[0] !== size && out.firstPeriod === 0) {
        // Period 0 given and a size column: trust period 0, but a count above the stated size
        // is flagged (retention over 100% of the cohort), never absorbed silently.
        if (vals.some(function (v) { return v > size + 1e-9; })) { out.overSize++; overStated = true; }
        size = vals[0];
      }
    }
    if (!(size > 0)) { out.skipped++; return; }
    out.cohorts.push({ label: label, size: size, values: vals, weighted: weighted, overStated: overStated });
  });
  out.weighted = out.cohorts.length > 0 && out.cohorts.every(function (c) { return c.weighted; });
  return out;
}

/* ---------------- one row per customer ---------------- */

function parseDate(s) {
  var t = String(s === undefined ? "" : s).trim().replace(/^"|"$/g, "").trim();
  if (!t) return null;
  var m;
  if ((m = t.match(/^(\d{4})[-\/.](\d{1,2})(?:[-\/.](\d{1,2}))?(?:[T\s].*)?$/))) return mk(+m[1], +m[2], m[3] ? +m[3] : 1);
  if ((m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})(?:\s.*)?$/))) { var y = +m[3]; if (y < 100) y += 2000; return mk(y, +m[1], +m[2]); }
  return undefined;
  function mk(y, mo, d) {
    if (y < YEAR_MIN || y > YEAR_MAX || mo < 1 || mo > 12 || d < 1 || d > 31) return undefined;
    var dt = new Date(Date.UTC(y, mo - 1, d));
    if (dt.getUTCMonth() !== mo - 1) return undefined;
    return { y: y, m: mo, d: d, t: dt.getTime() };
  }
}
function monthIndex(dt) { return dt.y * 12 + (dt.m - 1); }
function monthStartT(mi) { return Date.UTC(Math.floor(mi / 12), mi % 12, 1); }
function monthLabel(mi) { var y = Math.floor(mi / 12), m = mi % 12 + 1; return y + "-" + (m < 10 ? "0" : "") + m; }

// A customer counts as retained in month k when they had not ended before the
// first day of the k-th month after the month they started. Month k is only
// observed for a cohort once its first day is on or before the as-of date.
function parseCustomers(text, opts) {
  opts = opts || {};
  var L = lines(text), out = { cohorts: [], unreadable: 0, endBeforeStart: 0, customers: 0, asOf: null };
  if (!L.length) return out;
  var delim = detectDelim(L), rows = L.map(function (l) { return splitRow(l, delim); });
  var sCol = -1, eCol = -1, first = rows[0];
  var headerLike = first.every(function (c) { return parseDate(c) === undefined || isBlank(c); }) && first.some(function (c) { return /[a-z]/i.test(c); });
  if (headerLike) {
    first.forEach(function (c, i) {
      if (sCol < 0 && /start|sign.?up|created|joined|acquired|subscribed|first/i.test(c)) sCol = i;
      else if (eCol < 0 && /end|cancel|churn|lost|last|stopp?ed|closed/i.test(c)) eCol = i;
    });
    rows = rows.slice(1);
  }
  if (sCol < 0 || eCol < 0) {
    var w = rows.length ? rows[0].length : 0;
    if (w >= 3) { sCol = w - 2; eCol = w - 1; } else { sCol = 0; eCol = 1; }
  }
  var recs = [], maxT = -Infinity;
  rows.forEach(function (r) {
    var s = parseDate(r[sCol]), e = isBlank(r[eCol]) ? null : parseDate(r[eCol]);
    if (!s || e === undefined) { out.unreadable++; return; }
    if (e && e.t < s.t) { out.endBeforeStart++; return; }
    recs.push({ s: s, e: e });
    maxT = Math.max(maxT, s.t, e ? e.t : -Infinity);
  });
  out.customers = recs.length;
  if (!recs.length) return out;
  var asOf = opts.asOf ? parseDate(opts.asOf) : null;
  var asOfT = asOf ? asOf.t : maxT;
  out.asOf = new Date(asOfT).toISOString().slice(0, 10);
  var firstMi = Infinity, asOfMi = monthIndex(parseDate(out.asOf));
  recs.forEach(function (x) { if (x.s.t <= asOfT) firstMi = Math.min(firstMi, monthIndex(x.s)); });
  if (firstMi !== Infinity && asOfMi - firstMi + 1 > MAX_PERIODS) { out.tooLong = { periods: asOfMi - firstMi + 1, from: monthLabel(firstMi), to: monthLabel(asOfMi), word: "month" }; return out; }
  var by = {};
  recs.forEach(function (x) {
    if (x.s.t > asOfT) return;
    var mi = monthIndex(x.s);
    (by[mi] = by[mi] || []).push(x);
  });
  Object.keys(by).map(Number).sort(function (a, b) { return a - b; }).forEach(function (mi) {
    var g = by[mi], vals = [];
    for (var k = 0; ; k++) {
      var t0 = monthStartT(mi + k);
      if (k > 0 && t0 > asOfT) break;
      if (k === 0) { vals.push(g.length); continue; }
      vals.push(g.filter(function (x) { return !x.e || x.e.t >= t0; }).length);
      if (k > 600) break;
    }
    out.cohorts.push({ label: monthLabel(mi), size: g.length, values: vals, weighted: true });
  });
  out.weighted = true;
  // Every cohort runs to the as-of month, so the cohorts sit on one calendar, from the first one's month.
  out.endAligned = true;
  if (out.cohorts.length) { var mi0 = monthIndex(parseDate(out.cohorts[0].label)), T = out.cohorts[0].values.length; out.calendar = []; for (var ci = 0; ci < T; ci++) out.calendar.push(monthLabel(mi0 + ci)); }
  return out;
}

/* ---------------- an activity or payment log ---------------- */

// Periods for a log: months, calendar quarters, or weeks that start on Monday.
var DAY = 86400000;
function periodIndex(dt, period) {
  if (period === "quarter") return dt.y * 4 + Math.floor((dt.m - 1) / 3);
  if (period === "week") return Math.floor((dt.t / DAY + 3) / 7);     // 1970-01-01 was a Thursday
  return monthIndex(dt);
}
function periodStartT(i, period) {
  if (period === "quarter") return Date.UTC(Math.floor(i / 4), (i % 4) * 3, 1);
  if (period === "week") return (i * 7 - 3) * DAY;
  return monthStartT(i);
}
function periodLabel(i, period) {
  if (period === "quarter") return Math.floor(i / 4) + "-Q" + (i % 4 + 1);
  if (period === "week") return new Date(periodStartT(i, "week")).toISOString().slice(0, 10);
  return monthLabel(i);
}
// Rows whose status says the payment or event did not happen are left out.
var NOT_DONE_RE = /fail|declin|refund|void|uncollect|cancel|disput|pending|draft|incomplete|unpaid|^open$/i;

// One row per event: a customer, a date and, for revenue, an amount. Each customer's cohort is
// the period of their first row. A customer counts in period k when they have at least one row
// in it; revenue in period k is the sum of their amounts in it. Only periods that have ended
// on or before the as-of date count, so a part month never reads as churn.
function parseEvents(text, opts) {
  opts = opts || {};
  var period = opts.period === "week" || opts.period === "quarter" ? opts.period : "month";
  var revenue = opts.measure === "revenue";
  var L = lines(text), out = { source: "events", period: period, cohorts: [], rows: 0, used: 0, unreadable: 0, noCustomer: 0, noAmount: 0, negative: 0,
    notDone: 0, notDoneWords: [], afterAsOf: 0, customers: 0, partial: null, zeroStart: 0, asOf: null, columns: null, weighted: true };
  if (!L.length) return out;
  var delim = detectDelim(L), rows = L.map(function (l) { return splitRow(l, delim); });
  var first = rows[0], cCol = -1, dCol = -1, aCol = -1, sCol = -1;
  var headerLike = first.some(function (c) { return /[a-z]/i.test(c); }) && first.every(function (c) { return !parseDate(c) || isBlank(c); });
  if (headerLike) {
    var heads = first.map(function (c) { return String(c).trim().replace(/^"|"$/g, "").trim(); });
    var body = rows.slice(1, 51);
    var share = function (i, test) { var n = 0, m = 0; body.forEach(function (r) { if (!isBlank(r[i])) { m++; if (test(r[i])) n++; } }); return m ? n / m : 0; };
    heads.forEach(function (h, i) {
      if (sCol < 0 && /\b(status|state|outcome)\b/i.test(h)) { sCol = i; return; }
      if (dCol < 0 && /date|created|time|paid at|^day$|^month$|period|timestamp|_at$|\bat$/i.test(h) && share(i, function (v) { return !!parseDate(v); }) >= 0.8) { dCol = i; return; }
      if (aCol < 0 && /amount|total|revenue|mrr|price|value|net|gross|^paid$/i.test(h) && share(i, function (v) { return !isNaN(num(v)) || /^\s*-/.test(v); }) >= 0.8) { aCol = i; return; }
      if (cCol < 0 && /customer|client|account|user|email|subscriber|company|member|org|^id$/i.test(h)) cCol = i;
    });
    rows = rows.slice(1);
  }
  if (cCol < 0 || dCol < 0) {   // no header, or one this reader does not know: customer, date, then amount
    cCol = 0; dCol = 1; if (aCol < 0 && first.length > 2) aCol = 2;
  }
  out.columns = { customer: cCol, date: dCol, amount: aCol, status: sCol };
  if (revenue && aCol < 0) { out.noAmountColumn = true; return out; }
  var recs = [], maxT = -Infinity, words = {};
  rows.forEach(function (r) {
    out.rows++;
    if (sCol >= 0 && !isBlank(r[sCol]) && NOT_DONE_RE.test(String(r[sCol]).trim())) { out.notDone++; words[clean(String(r[sCol]).toLowerCase(), 30)] = 1; return; }
    var who = String(r[cCol] === undefined ? "" : r[cCol]).trim().replace(/^"|"$/g, "").trim().toLowerCase();
    if (!who) { out.noCustomer++; return; }
    var d = parseDate(r[dCol]);
    if (!d) { out.unreadable++; return; }
    var amt = 0;
    if (revenue) {
      if (isBlank(r[aCol])) { out.noAmount++; return; }
      var raw = String(r[aCol]).trim().replace(/^"|"$/g, "").trim();
      var neg = /^-|^\(.*\)$/.test(raw);
      amt = num(raw.replace(/^\((.*)\)$/, "$1").replace(/^-/, ""));
      if (isNaN(amt)) { out.unreadable++; return; }
      if (neg) { out.negative++; return; }
    }
    recs.push({ who: who, d: d, amt: amt });
    if (d.t > maxT) maxT = d.t;
  });
  out.notDoneWords = Object.keys(words).sort();
  if (!recs.length) return out;
  var asOfD = opts.asOf ? parseDate(opts.asOf) : null;
  var asOfT = asOfD ? asOfD.t : maxT;
  out.asOf = new Date(asOfT).toISOString().slice(0, 10);
  // the last period that has ended by the as-of date: the as-of period itself when the as-of
  // date is its last day, else the one before it
  var asOfP = periodIndex(parseDate(out.asOf), period);
  var lastDone = periodStartT(asOfP + 1, period) <= asOfT + DAY ? asOfP : asOfP - 1;
  var byWho = {}, partRows = 0;
  recs.forEach(function (x) {
    if (x.d.t > asOfT) { out.afterAsOf++; return; }
    out.used++;
    var p = periodIndex(x.d, period), c = byWho[x.who];
    if (p > lastDone) partRows++;
    if (!c) c = byWho[x.who] = { first: p, at: {} };
    if (p < c.first) c.first = p;
    c.at[p] = (c.at[p] || 0) + (revenue ? x.amt : 1);
  });
  var groups = {}, partialN = 0;
  Object.keys(byWho).forEach(function (w) {
    var c = byWho[w];
    if (c.first > lastDone) { partialN++; return; }
    (groups[c.first] = groups[c.first] || []).push(c);
  });
  var firstP = Infinity;
  Object.keys(groups).forEach(function (g) { if (+g < firstP) firstP = +g; });
  if (firstP !== Infinity && lastDone - firstP + 1 > MAX_PERIODS) { out.tooLong = { periods: lastDone - firstP + 1, from: periodLabel(firstP, period), to: periodLabel(lastDone, period), word: period }; return out; }
  out.customers = Object.keys(byWho).length - partialN;
  if (partRows) out.partial = { customers: partialN, rows: partRows, label: periodLabel(lastDone + 1, period) };
  Object.keys(groups).map(Number).sort(function (a, b) { return a - b; }).forEach(function (p) {
    var g = groups[p], vals = [];
    for (var k = 0; p + k <= lastDone; k++) {
      var v = 0;
      g.forEach(function (c) { var a = c.at[p + k]; if (a) v += revenue ? a : 1; });
      vals.push(revenue ? Math.round(v * 100) / 100 : v);
    }
    if (!(vals[0] > 0)) { out.zeroStart++; return; }
    out.cohorts.push({ label: periodLabel(p, period), size: vals[0], values: vals, weighted: true, customers: g.length, start: p });
  });
  // Every cohort runs to the last ended period, so the cohorts sit on one calendar.
  out.endAligned = true;
  if (out.cohorts.length) { out.calendar = []; for (var q = out.cohorts[0].start; q <= lastDone; q++) out.calendar.push(periodLabel(q, period)); out.cohorts.forEach(function (c) { delete c.start; }); }
  return out;
}

/* ---------------- analysis ---------------- */

function chain(cohorts) {
  var K = 0;
  cohorts.forEach(function (c) { K = Math.max(K, c.values.length); });
  var S = [1], n = [cohorts.length], atRisk = [], survived = [], gw = [0], gwOk = true, cum = 0;
  for (var k = 1; k < K; k++) {
    var num_ = 0, den = 0, cnt = 0;
    cohorts.forEach(function (c) { if (c.values.length > k) { num_ += c.values[k]; den += c.values[k - 1]; cnt++; } });
    n.push(cnt);
    atRisk.push(den); survived.push(num_);
    if (den <= 0) { S.push(S[k - 1] === 0 ? 0 : null); gw.push(null); continue; }
    S.push(S[k - 1] === null ? null : S[k - 1] * num_ / den);
    var d = den - num_;
    if (d < 0 || num_ <= 0) gwOk = false;
    if (gwOk) { cum += d / (den * num_); gw.push(cum); } else gw.push(null);
  }
  return { S: S, n: n, greenwood: gw, greenwoodOk: gwOk, atRisk: atRisk, survived: survived };
}

// Text someone typed, for a label or a message: one line, cut at n characters.
function clean(v, n) {
  var t = String(v).slice(0, 4000).replace(/[\s\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").trim();
  n = n || LABEL_MAX;
  return t.length > n ? t.slice(0, n) + "…" : t;
}
// A value someone gave, for a refusal: as JSON, cut short; "nothing" when it was left out.
function got(v) {
  if (v === undefined) return "nothing";
  var t; try { t = JSON.stringify(v); } catch (e) { t = String(v); }
  t = String(t);
  return t.length > 60 ? t.slice(0, 60) + "…" : t;
}
// A p-value for print, on the side of 0.05 that it was judged on.
function pText(p) {
  if (p < 0.001) return "p < 0.001";
  for (var d = 3; d <= 6; d++) { var t = p.toFixed(d); if ((+t < 0.05) === (p < 0.05)) return "p = " + t; }
  return "p = " + p;
}
// A difference in points for print. Signed, and never "-0.0". "under" is the judgement against the one-point
// line where one was made, so the figure falls on its side of that line; "mustShow" is for a difference the
// read-out calls a difference, which must not print as zero.
function ptsDiff(diff, under, mustShow) {
  var x = Math.abs(diff) * 100, t = x.toFixed(1);
  for (var d = 1; d <= 4; d++) { t = x.toFixed(d); if ((under === null || (+t < 1) === under) && (!mustShow || +t > 0)) break; }
  return (+t === 0 ? "" : diff > 0 ? "+" : "-") + t;
}
// A move for print beside the threshold it was judged against, with as few decimals as keeps it on its side:
// 1.96 under a threshold of 2, never "2.0"; 2.04 at a threshold of 2.04, never "2.0".
function underText(x, line) { for (var d = 1; d <= 4; d++) { var t = x.toFixed(d); if (+t < line) return t; } return String(x); }
function atLeastText(x, line) { for (var d = 1; d <= 4; d++) { var t = x.toFixed(d); if (+t >= line - EPS) return t; } return String(x); }
// Two rates side by side, with as few decimals as shows them apart: from "from" decimals up to "upTo". Rates
// that still print alike at "upTo" are left at "from" decimals.
function ratePair(a, b, from, upTo) {
  var lo = from || 0, hi = upTo === undefined ? 4 : upTo;
  for (var d = lo; d <= hi; d++) { var x = (a * 100).toFixed(d), y = (b * 100).toFixed(d); if (x !== y) return [x + "%", y + "%"]; }
  return [(a * 100).toFixed(lo) + "%", (b * 100).toFixed(lo) + "%"];
}

function lastReliable(n) { var r = 0; for (var k = 0; k < n.length; k++) if (n[k] >= MIN_COHORTS) r = k; return r; }

function ptsText(n) { return n + (n === 1 ? " point" : " points"); }

// The latest move inside the judged window that breaks the levelling-off rule, for the
// not-flat finding: which two periods, how many points and in which direction.
function breakingMove(S, last, flatPts) {
  for (var j = last; j > last - FLAT_MIN_AFTER; j--) {
    if (S[j] === null || S[j - 1] === null) return null;
    var d = S[j] - S[j - 1];
    if (Math.abs(d) >= flatPts / 100 - EPS) return { from: j - 1, to: j, pts: Math.abs(d) * 100, down: d < 0 };
  }
  return null;
}

function flattening(S, last, flatPts) {
  var thr = flatPts / 100;
  for (var F = 1; F <= last - FLAT_MIN_AFTER; F++) {
    var ok = true;
    for (var j = F + 1; j <= last; j++) { if (S[j] === null || S[j - 1] === null || Math.abs(S[j - 1] - S[j]) >= thr - EPS) { ok = false; break; } }
    if (ok) {
      var tail = S.slice(F, last + 1), most = 0;
      for (var q = F + 1; q <= last; q++) most = Math.max(most, Math.abs(S[q - 1] - S[q]) * 100);
      // maxMove: the largest move between the periods judged, in points, so the verdict can be checked
      return { period: F, level: tail.reduce(function (a, b) { return a + b; }, 0) / tail.length, judgedOver: last - F, maxMove: most, maxMoveText: underText(most, flatPts) };
    }
  }
  return null;
}

function normCdf(z) { var t = 1 / (1 + 0.2316419 * Math.abs(z)), d = 0.3989423 * Math.exp(-z * z / 2); var p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return z > 0 ? 1 - p : p; }

function autoComparePeriod(cohorts) {
  var best = null;
  for (var k = 1; k <= 12; k++) {
    var c = cohorts.filter(function (x) { return x.values.length > k; }).length;
    if (c >= Math.max(4, Math.ceil(cohorts.length / 2))) best = k;
  }
  return best;
}

function compareCohorts(cohorts, P, measure, weighted) {
  var at = cohorts.filter(function (c) { return c.values.length > P; });
  if (at.length < 4) return null;
  var h = Math.floor(at.length / 2), older = at.slice(0, h), newer = at.slice(at.length - h);
  function pool(g) { var a = 0, b = 0; g.forEach(function (c) { a += c.values[P]; b += c.size; }); return { retained: a, size: b, rate: a / b, cohorts: g.length, from: g[0].label, to: g[g.length - 1].label }; }
  var o = pool(older), nw = pool(newer), diff = nw.rate - o.rate, test = null;
  if (measure === "customers" && weighted && o.rate <= 1 && nw.rate <= 1) {
    var p = (o.retained + nw.retained) / (o.size + nw.size), se = Math.sqrt(p * (1 - p) * (1 / o.size + 1 / nw.size));
    if (se > 0) { var z = diff / se; test = { z: z, p: 2 * (1 - normCdf(Math.abs(z))) }; }
  }
  var rates = at.map(function (c) { return { label: c.label, rate: c.values[P] / c.size, size: c.size }; });
  var sorted = rates.slice().sort(function (a, b) { return b.rate - a.rate; });
  var ends = ratePair(sorted[0].rate, sorted[sorted.length - 1].rate, 0, 2);   // the best and the weakest, told apart when two decimals can
  var sig = !!test && test.p < 0.05, same = !test && Math.abs(diff) < 0.01 - EPS;   // a difference of exactly one point is not under it, whatever the float noise
  // the two pooled rates are told apart when the verdict says they differ, and left at one decimal when it does not
  var halves = sig || (!test && !same) ? ratePair(o.rate, nw.rate, 1, 6) : [fmtPct(o.rate, 1), fmtPct(nw.rate, 1)];
  var verdict = test ? (sig ? (diff > 0 ? "Newer cohorts retain better" : "Newer cohorts retain worse") : "No clear difference between newer and older cohorts")
    : (same ? "Newer and older cohorts look about the same" : (diff > 0 ? "Newer cohorts look better" : "Newer cohorts look worse") + " (no significance test for this data)");
  return { period: P, older: o, newer: nw, diff: diff, test: test, best: sorted[0], worst: sorted[sorted.length - 1], cohortsCompared: at.length, middleLeftOut: at.length - 2 * h,
    significant: sig, verdict: verdict, diffText: ptsDiff(diff, test ? null : same, sig || (!test && !same)), pText: test ? pText(test.p) : null,
    bestRateText: ends[0], worstRateText: ends[1], olderRateText: halves[0], newerRateText: halves[1] };
}

function analyse(parsed, opts) {
  opts = opts || {};
  var measure = opts.measure === "revenue" ? "revenue" : "customers";
  var flatPts = isFinite(opts.flatPts) && opts.flatPts > 0 ? +opts.flatPts : FLAT_PTS_DEFAULT;
  var cohorts = (parsed.cohorts || []).filter(function (c) { return c.values.length >= 1; });
  var base = { ok: false, measure: measure, cohortCount: cohorts.length };
  var stop = function (code, message, hint) { base.error = code; base.message = message; base.hint = hint; return base; };
  if (parsed.tooLong) return stop("too_long", "The data runs over " + fmtAmt(parsed.tooLong.periods) + " " + parsed.tooLong.word + "s, from " + parsed.tooLong.from + " to " + parsed.tooLong.to + ", and this tool reads up to " + MAX_PERIODS + ".", "Check the dates and the as-of date for a slip.");
  if (!cohorts.length) { base.error = "no_rows"; return base; }
  if (cohorts.length > MAX_PERIODS) return stop("too_long", "There are " + fmtAmt(cohorts.length) + " cohorts, and this tool reads up to " + MAX_PERIODS + ".", "Group them into longer periods, or leave the oldest out.");
  var longC = cohorts.filter(function (c) { return c.values.length > MAX_PERIODS + 1; })[0];
  if (longC) return stop("too_long", "Cohort \"" + longC.label + "\" has " + fmtAmt(longC.values.length - 1) + " later periods, and this tool reads up to " + MAX_PERIODS + ".", "Group them into longer periods.");
  var bigC = cohorts.filter(function (c) { return !(c.size <= MAX_FIGURE) || c.values.some(function (v) { return !(v <= MAX_FIGURE); }); })[0];
  if (bigC) return stop("too_big", "Cohort \"" + bigC.label + "\" has a figure over " + fmtAmt(MAX_FIGURE) + ", the largest this tool reads.", "Check it for a slip, or give the amounts in thousands.");
  var wildC = cohorts.filter(function (c) { return c.values.some(function (v) { return !(v / c.size <= MAX_RATE); }); })[0];
  if (wildC) return stop("off_scale", "Cohort \"" + wildC.label + "\" grows to more than " + fmtAmt(MAX_RATE) + " times its starting size. That is a slip in the data, not a curve.", "Check its first period: retention is measured against it.");
  if (!cohorts.some(function (c) { return c.values.length >= 2; })) { base.error = "one_period"; return base; }

  var ch = chain(cohorts), S = ch.S, last = lastReliable(ch.n);
  if (S.some(function (v) { return v !== null && !(v <= MAX_RATE); })) return stop("off_scale", "The average curve grows to more than " + fmtAmt(MAX_RATE) + " times its start. That is a slip in the data, not a curve.", "Check each cohort's first period: retention is measured against it.");
  var weighted = parsed.weighted !== false;
  // A log gives an activity curve, where customers can come back: Greenwood's band is for survival.
  var isLog = parsed.source === "events";
  var band = null;
  if (measure === "customers" && weighted && ch.greenwoodOk && !isLog) {
    band = S.map(function (s, k) {
      if (s === null || ch.greenwood[k] === null) return null;
      var se = s * Math.sqrt(ch.greenwood[k]);
      return { lo: Math.max(0, s - Z95 * se), hi: Math.min(1, s + Z95 * se) };
    });
  }
  var flat = last >= FLAT_MIN_AFTER + 1 ? flattening(S, last, flatPts) : null;
  var K = Math.min(12, last + 1), area = 0;
  for (var k = 0; k < K; k++) area += S[k] === null ? 0 : S[k];
  var P = opts.comparePeriod && opts.comparePeriod > 0 ? opts.comparePeriod : autoComparePeriod(cohorts);
  var cmp = P ? compareCohorts(cohorts, P, measure, weighted) : null;

  var findings = [];
  var gains = cohorts.filter(function (c) { for (var i = 1; i < c.values.length; i++) if (c.values[i] > c.values[i - 1] + 1e-9) return true; return false; }).length;
  if (isLog && measure === "customers") findings.push({ level: "info", id: "activity", text: "This is an activity curve: a customer counts in a " + (parsed.period || "month") + " when they have at least one row in it, so a customer who comes back is counted again. A " + (parsed.period || "month") + " with no row for a customer is not proof that they left." });
  if (isLog) logFindings(parsed, measure).forEach(function (f) { findings.push(f); });
  if (measure === "customers" && gains && !isLog) findings.push({ level: "warn", id: "gains", text: gains + " cohort" + (gains === 1 ? " gains" : "s gain") + " customers between periods. If these are active users coming back, that is reactivation and the curve is an activity curve, not a survival curve. If they are paying customers, check the data: a customer cannot rejoin a cohort they left without a reactivation rule." });
  // One finding per problem, not per symptom: a cohort whose size column is below a count AND whose later
  // period beats its first is one cohort with retention over 100%, counted once.
  var overLater = measure === "customers" ? cohorts.filter(function (c) { return c.values.some(function (v) { return v > c.size + 1e-9; }); }) : [];
  var overAny = cohorts.filter(function (c) { return c.overStated || overLater.indexOf(c) >= 0; });
  if (overAny.length) {
    var nStated = overAny.filter(function (c) { return c.overStated; }).length, nLater = overLater.length;
    var why = [];
    if (nStated) why.push((nStated === overAny.length ? "" : nStated + " of them ") + "a count above the size in the size column (the tool used the first period's count as the size instead)");
    if (nLater) why.push((nLater === overAny.length ? "" : nLater + " of them ") + "more customers in a later period than in the first");
    findings.push({ level: "fix", id: "over-100", text: overAny.length + " cohort" + (overAny.length === 1 ? " shows" : "s show") + " retention over 100%: " + why.join("; ") + ". Check which number is the real starting size" + (nLater ? ", or switch the measure to revenue if the data is revenue" : "") + "." });
  }
  if (!weighted) findings.push({ level: "info", id: "unweighted", text: "No cohort sizes were given, so every cohort counts equally. Add a size column (headed \"size\") to weight large cohorts more than small ones." });
  if (parsed.gaps) findings.push({ level: "warn", id: "gaps", text: parsed.gaps + " row" + (parsed.gaps === 1 ? " has" : "s have") + " a blank cell followed by more numbers. The tool reads a blank as \"not reached yet\", so everything after the first blank in those rows was ignored." });
  if (parsed.skipped) findings.push({ level: "info", id: "skipped", text: parsed.skipped + " row" + (parsed.skipped === 1 ? " was" : "s were") + " left out because they could not be read as a cohort with a starting size." });
  if (parsed.unreadable) findings.push({ level: "info", id: "unreadable", text: parsed.unreadable + " customer row" + (parsed.unreadable === 1 ? "" : "s") + " had a start or end date that could not be read, and " + (parsed.unreadable === 1 ? "was" : "were") + " left out. Dates are read as YYYY-MM-DD, YYYY-MM or MM/DD/YYYY, for the years 1900 to 2199." });
  if (parsed.endBeforeStart) findings.push({ level: "warn", id: "end-before-start", text: parsed.endBeforeStart + " customer" + (parsed.endBeforeStart === 1 ? " ends" : "s end") + " before they start, and " + (parsed.endBeforeStart === 1 ? "was" : "were") + " left out. Check whether the two date columns are swapped." });
  var totalStart = cohorts.reduce(function (t, c) { return t + c.size; }, 0);
  if (measure === "customers" && weighted && totalStart < 50) findings.push({ level: "warn", id: "small", text: "There are only " + fmtAmt(totalStart) + " customers in total. With numbers this small, one customer moves a cohort's retention by several points, so read the shape of the curve rather than the exact percentages." });
  if (last < 3) findings.push({ level: "warn", id: "thin", text: "Only " + (last + 1) + " period" + (last === 0 ? " has" : "s have") + " data from at least " + MIN_COHORTS + " cohorts. The curve is shown, but it is too short to say whether it levels off." });
  if (ch.n[ch.n.length - 1] < MIN_COHORTS && ch.n.length - 1 > last) findings.push({ level: "info", id: "tail", text: "Periods " + (last + 1) + " to " + (ch.n.length - 1) + " come from fewer than " + MIN_COHORTS + " cohorts. They are drawn dashed and are not used to judge where the curve levels off." });
  if (last >= FLAT_MIN_AFTER + 1 && !flat) {
    var mv = breakingMove(S, last, flatPts);
    findings.push({ level: "warn", id: "not-flat", text: mv
      ? "The curve has not levelled off within the data: from period " + mv.from + " to period " + mv.to + " it " + (mv.down ? "falls " : "rises ") + atLeastText(mv.pts, flatPts) + " points of the starting cohort, against a threshold of " + ptsText(flatPts) + "." +
        (mv.down ? "" : " The level it settles at is not known yet.")
      : "The curve has not levelled off within the data." });
  }
  if (cmp && cmp.significant) findings.push({ level: cmp.diff > 0 ? "info" : "warn", id: "trend", text: "Newer cohorts retain " + (cmp.diff > 0 ? "better" : "worse") + " than older ones at period " + cmp.period + ": " + ratePair(cmp.newer.rate, cmp.older.rate).join(" against ") + " (" + cmp.pText + "). " + (cmp.diff > 0 ? "Something that changed between them is working. Find out what it was before it gets undone." : "Find out what changed between them: the channel, the customer, the product or the onboarding.") });
  if (measure === "revenue" && S[last] > 1 && isLog) findings.push({ level: "info", id: "nrr-over-100", text: "Revenue in the average cohort ends above where it started: what the customers who stayed pay has grown by more than what the customers who left paid, over the first " + last + " periods." });
  else if (measure === "revenue" && S[last] > 1) findings.push({ level: "info", id: "nrr-over-100", text: "Revenue in the average cohort ends above where it started: expansion outweighs churn and contraction over the first " + last + " periods." });

  // Each cohort's retention as a share of its start, and the average at the periods people quote.
  var matrix = cohorts.map(function (c) { return c.values.map(function (v) { return v / c.size; }); });
  var layers = layerCake(parsed, cohorts);
  var milestones = MILESTONES.filter(function (k) { return k < S.length; }).map(function (k) {
    return { period: k, value: S[k], cohorts: ch.n[k], reliable: ch.n[k] >= MIN_COHORTS, band: band && band[k] ? band[k] : null };
  });
  return {
    ok: true, measure: measure, weighted: weighted, flatPts: flatPts,
    cohorts: cohorts, curve: S, cohortsAt: ch.n, band: band, lastReliable: last, matrix: matrix, milestones: milestones,
    flattening: flat, area: { periods: K, value: area }, compare: cmp, layers: layers,
    findings: findings, asOf: parsed.asOf || null
  };
}

// Each period's customers or revenue split into the cohort that started in it and the cohorts
// before it, the "layer cake". The cohorts must sit on one calendar: a customer list or a log
// runs every cohort to the same last period; a table or a list of cohorts must be a staircase,
// oldest first, each cohort one period shorter than the one before, so every row ends in the
// same period. A table says nothing about cohorts after its newest row, so it is split up to
// that row's period only. Cohorts in percent with no sizes cannot be added up.
var LAYER_WHY = {
  "no-sizes": "the cohorts are percentages with no sizes, so they cannot be added up. Give each cohort's size to split each period",
  "not-staircase": "the rows do not end in the same period. Each cohort, oldest first, should be one period shorter than the one before"
};
function layerCake(parsed, cohorts) {
  if (parsed.weighted === false) return { ok: false, reason: "no-sizes" };
  var T = 0, starts;
  cohorts.forEach(function (c) { T = Math.max(T, c.values.length); });
  if (parsed.endAligned) starts = cohorts.map(function (c) { return T - c.values.length; });
  else {
    var stair = cohorts.every(function (c, i) { return c.values.length === cohorts[0].values.length - i; });
    if (!stair) return { ok: false, reason: "not-staircase" };
    starts = cohorts.map(function (c, i) { return i; });
    var cut = T > cohorts.length;
    T = cohorts.length;
  }
  var labels = parsed.endAligned ? parsed.calendar : cohorts.map(function (c) { return c.label; });
  var periods = [];
  for (var t = 0; t < T; t++) {
    var fromNew = 0, fromEarlier = 0, earlier = 0, isNew = false;
    cohorts.forEach(function (c, i) {
      var k = t - starts[i];
      if (k < 0 || k >= c.values.length) return;
      if (k === 0) { fromNew += c.values[0]; isNew = true; } else { fromEarlier += c.values[k]; earlier++; }
    });
    var total = fromNew + fromEarlier, prev = t ? periods[t - 1].total : null;
    periods.push({ label: labels[t], total: total, fromNew: fromNew, fromEarlier: fromEarlier, earlierShare: total > 0 ? fromEarlier / total : null,
      earlierCohorts: earlier, newCohort: isNew, earlierChange: prev === null ? null : fromEarlier - prev });
  }
  return { ok: true, periods: periods, cut: !!cut };
}

// What the log reader left out, and why, as findings. Nothing is dropped without a line here.
function logFindings(p, measure) {
  var f = [], w = p.period || "month", rowsT = function (n) { return n + " row" + (n === 1 ? "" : "s"); }, was = function (n) { return n === 1 ? "was" : "were"; };
  if (p.notDone) f.push({ level: "info", id: "not-done", text: rowsT(p.notDone) + " with a status of " + p.notDoneWords.slice(0, 4).map(function (x) { return "\"" + x + "\""; }).join(", ") + (p.notDoneWords.length > 4 ? " and others" : "") + " " + was(p.notDone) + " left out: a failed, refunded, void or pending payment is not a customer paying." });
  if (p.negative) f.push({ level: "warn", id: "negative", text: rowsT(p.negative) + " with a negative amount (refunds or credits) " + was(p.negative) + " left out, so revenue in the " + w + "s they fall in reads a little high. Net them into the original payments to count them." });
  if (p.noCustomer) f.push({ level: "info", id: "no-customer", text: rowsT(p.noCustomer) + " had no customer and " + was(p.noCustomer) + " left out." });
  if (p.unreadable) f.push({ level: "info", id: "unreadable", text: rowsT(p.unreadable) + " had a date" + (measure === "revenue" ? " or an amount" : "") + " that could not be read, and " + was(p.unreadable) + " left out. Dates are read as YYYY-MM-DD, YYYY-MM or MM/DD/YYYY, for the years 1900 to 2199." });
  if (p.noAmount) f.push({ level: "info", id: "no-amount", text: rowsT(p.noAmount) + " had no amount and " + was(p.noAmount) + " left out of revenue." });
  if (p.afterAsOf) f.push({ level: "info", id: "after-as-of", text: rowsT(p.afterAsOf) + " dated after the as-of date (" + p.asOf + ") " + was(p.afterAsOf) + " left out." });
  if (p.partial) f.push({ level: "info", id: "partial", text: (p.partial.customers ? p.partial.customers + " customer" + (p.partial.customers === 1 ? " whose first row is in " + p.partial.label + " is" : "s whose first row is in " + p.partial.label + " are") + " left out, and so is " + p.partial.label + " for every cohort"
    : p.partial.label + " is left out for every cohort") + ": that " + w + " has not ended on " + p.asOf + ", and a part " + w + " would read as churn." });
  if (p.zeroStart) f.push({ level: "warn", id: "zero-start", text: p.zeroStart + " cohort" + (p.zeroStart === 1 ? " brought" : "s brought") + " in no revenue in " + (p.zeroStart === 1 ? "its" : "their") + " first " + w + " and " + (p.zeroStart === 1 ? "was" : "were") + " left out: revenue retention is measured against the first " + w + "'s revenue." });
  return f;
}

/* ---------------- sample data ---------------- */

// Synthetic cohorts for trying the tool. Not real customers.
function sampleTable(seed) {
  var rnd = mulberry32(seed || 11), rows = ["cohort,month 0,month 1,month 2,month 3,month 4,month 5,month 6,month 7,month 8,month 9,month 10,month 11"];
  var months = ["2025-10", "2025-11", "2025-12", "2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09"];
  months.forEach(function (lab, i) {
    var size = 80 + Math.floor(rnd() * 120), floor = 0.34 + 0.012 * i, row = [lab, size], alive = size;
    for (var k = 1; k < months.length - i; k++) {
      var target = size * (floor + (1 - floor) * Math.exp(-k / 1.8));
      var next = Math.min(alive, Math.max(0, Math.round(target + (rnd() - 0.5) * size * 0.03)));
      alive = next; row.push(next);
    }
    rows.push(row.join(","));
  });
  return rows.join("\n");
}

// A synthetic payment log for trying the log reader: Example Co.'s invented customers paying
// monthly, some leaving, a few coming back, some upgrading. Not real customers.
function sampleLog(seed) {
  var rnd = mulberry32(seed || 7), out = ["customer_id,paid_date,amount,status"], id = 1000;
  var plans = [29, 29, 29, 99, 99, 299];
  for (var start = 0; start < 12; start++) {
    var n = 40 + Math.floor(rnd() * 40);
    for (var i = 0; i < n; i++) {
      id++;
      var price = plans[Math.floor(rnd() * plans.length)], alive = true, gone = 0, day = 1 + Math.floor(rnd() * 27);
      for (var k = 0; start + k < 12; k++) {
        if (k > 0) {
          if (alive && rnd() < 0.13 * Math.exp(-k / 4) + 0.025) { alive = false; gone = k; }
          else if (!alive && k - gone <= 3 && rnd() < 0.05) alive = true;
          if (alive && price < 299 && rnd() < 0.03) price = price === 29 ? 99 : 299;
        }
        if (!alive) continue;
        var mi = 2025 * 12 + 11 + start + k, y = Math.floor(mi / 12), m = mi % 12 + 1;
        var date = y + "-" + (m < 10 ? "0" : "") + m + "-" + (day < 10 ? "0" : "") + day;
        var failed = rnd() < 0.015;
        out.push("C-" + id + "," + date + "," + price + (failed ? ",failed" : ",paid"));
        if (failed) out.push("C-" + id + "," + date + "," + price + ",paid");
      }
    }
  }
  return out.join("\n");
}

/* ---------------- strict reader for agents (the skill's run) ---------------- */

// The browser tool reads pasted text leniently and reports what it skipped as findings.
// run() takes one JSON config and refuses anything it would otherwise skip or absorb,
// naming the field. It then calls the same analyse() the page calls.
var SOURCES = {
  kaplanMeier: { who: "E. L. Kaplan and P. Meier", title: "Nonparametric estimation from incomplete observations", where: "Journal of the American Statistical Association 53 (1958)" },
  greenwood: { who: "M. Greenwood", title: "The natural duration of cancer", where: "Reports on Public Health and Medical Subjects 33 (1926)" },
  twoProportion: { who: "NIST/SEMATECH e-Handbook of Statistical Methods", title: "7.3.3. How can we determine whether two processes produce the same proportion of defectives?", url: "https://www.itl.nist.gov/div898/handbook/prc/section3/prc33.htm" },
  normalTail: { who: "M. Abramowitz and I. A. Stegun", title: "Handbook of Mathematical Functions", where: "National Bureau of Standards (1964), formula 26.2.17" }
};
var RULES = { MIN_COHORTS: MIN_COHORTS, FLAT_PTS_DEFAULT: FLAT_PTS_DEFAULT, FLAT_MIN_AFTER: FLAT_MIN_AFTER, Z95: Z95 };
var RUN_FIELDS = ["label", "measure", "period", "unit", "flatPts", "comparePeriod", "cohorts", "table", "customers", "events", "log", "asOf"];
var EVENT_FIELDS = ["customer", "date", "amount"];
var COHORT_FIELDS = ["label", "size", "values"];
var CUSTOMER_FIELDS = ["id", "start", "end"];
var PERIOD_WORDS = ["month", "week", "quarter"];

function inputError(msg, hint) { var e = new Error(msg); e.hint = hint; e.isInputError = true; return e; }
function isNum(v) { return typeof v === "number" && isFinite(v); }
function isObj(v) { return !!v && typeof v === "object" && !Array.isArray(v); }
function checkFields(c, allowed, where) {
  Object.keys(c).forEach(function (k) {
    if (allowed.indexOf(k) < 0) throw inputError(where + "Unknown field \"" + clean(k, 60) + "\".", "Allowed: " + allowed.join(", ") + ".");
  });
}
function readText(v, where, name) {
  if (v == null) return null;
  if (typeof v !== "string") throw inputError(where + "\"" + name + "\" must be text (got " + got(v) + ").");
  return clean(v) || null;
}
function oneOf(v, allowed, name, dflt) {
  if (v == null) return dflt;
  if (allowed.indexOf(v) < 0) throw inputError("\"" + name + "\" must be one of " + allowed.map(function (a) { return "\"" + a + "\""; }).join(", ") + " (got " + got(v) + ").");
  return v;
}
function overSize(c) { return c.values.some(function (v) { return v > c.size + 1e-9; }); }

// cohorts: [{ label, size (percent only), values: [period 0, period 1, ...] }], oldest first.
function readCohorts(list, unit, measure) {
  if (!Array.isArray(list)) throw inputError("\"cohorts\" must be a list of cohorts, oldest first.", "Each cohort: {\"label\": \"2026-01\", \"values\": [120, 84, 70]}.");
  if (!list.length) throw inputError("\"cohorts\" is empty.", "Give at least one cohort with a starting size and one later period.");
  if (list.length > MAX_PERIODS) throw inputError("\"cohorts\" has " + fmtAmt(list.length) + " cohorts; this engine reads up to " + MAX_PERIODS + ".", "Group them into longer periods, or leave the oldest out.");
  var sized = 0, out = [];
  list.forEach(function (c, i) {
    var where = "cohorts[" + i + "]: ";
    if (!isObj(c)) throw inputError(where + "each cohort must be a JSON object (got " + got(c) + ").");
    checkFields(c, COHORT_FIELDS, where);
    var label = readText(c.label, where, "label") || "Cohort " + (i + 1);
    where = "cohorts[" + i + "] (" + label + "): ";
    if (!Array.isArray(c.values) || !c.values.length) throw inputError(where + "\"values\" must be a list of numbers, period 0 first.");
    if (c.values.length > MAX_PERIODS + 1) throw inputError(where + "\"values\" has " + fmtAmt(c.values.length - 1) + " later periods; this engine reads up to " + MAX_PERIODS + ".", "Group them into longer periods.");
    c.values.forEach(function (v, k) {
      if (!isNum(v)) throw inputError(where + "period " + k + " must be a number (got " + got(v) + ").", "Leave off periods the cohort has not reached yet; do not fill them with blanks or text.");
      if (v < 0) throw inputError(where + "period " + k + " must be 0 or more (got " + got(v) + ").");
      if (v > MAX_FIGURE) throw inputError(where + "period " + k + " is over " + fmtAmt(MAX_FIGURE) + ", the largest figure this engine reads.", "Check it for a slip, or give the amounts in thousands.");
      if (measure === "customers" && unit === "count" && Math.floor(v) !== v) throw inputError(where + "period " + k + " must be a whole number of customers (got " + v + ").", "For revenue, set \"measure\": \"revenue\".");
    });
    var vals = c.values.slice(), size, weighted = true;
    if (unit === "count") {
      if (c.size != null) throw inputError(where + "\"size\" is only for percentages: with counts, period 0 is the cohort's starting size.");
      if (!(vals[0] > 0)) throw inputError(where + "period 0 is the cohort's starting size and must be above 0 (got " + vals[0] + ").");
      size = vals[0];
      if (measure === "customers") vals.forEach(function (v, k) {
        if (v > size) throw inputError(where + "period " + k + " has " + v + " customers, more than the " + size + " the cohort started with.", "A cohort cannot keep more customers than it started with. If this is revenue, set \"measure\": \"revenue\".");
      });
    } else {
      if (vals[0] !== 100) throw inputError(where + "period 0 must be 100 (the whole cohort) when \"unit\" is \"percent\" (got " + vals[0] + ").");
      if (measure === "customers") vals.forEach(function (v, k) {
        if (v > 100) throw inputError(where + "period " + k + " is " + v + "%, above the 100% the cohort started with.", "Customer retention cannot go above 100%. If this is revenue, set \"measure\": \"revenue\".");
      });
      if (c.size != null) {
        if (!isNum(c.size) || c.size <= 0) throw inputError(where + "\"size\" must be a number above 0 (got " + got(c.size) + ").");
        if (c.size > MAX_FIGURE) throw inputError(where + "\"size\" is over " + fmtAmt(MAX_FIGURE) + ", the largest figure this engine reads.");
        if (measure === "customers" && Math.floor(c.size) !== c.size) throw inputError(where + "\"size\" must be a whole number of customers (got " + c.size + ").");
        size = c.size; sized++;
      } else { size = 100; weighted = false; }
      var base = vals[0];
      vals = vals.map(function (p) { return p / base * size; });
    }
    out.push({ label: label, size: size, values: vals, weighted: weighted, overStated: false });
  });
  if (unit === "percent" && sized && sized !== list.length) throw inputError("Give \"size\" for every cohort or for none (" + sized + " of " + list.length + " have one).", "With sizes, large cohorts weigh more; without, every cohort counts equally.");
  return { cohorts: out, skipped: 0, gaps: 0, weighted: out.every(function (c) { return c.weighted; }) };
}

// table: the text the page reads, one row per cohort. Anything the page would skip is an error here.
function readTableText(text, unit, measure) {
  if (typeof text !== "string" || !text.trim()) throw inputError("\"table\" must be the cohort table as text (CSV or tab-separated), one row per cohort.");
  var p = parseTable(text, { unit: unit });
  if (p.skipped) throw inputError("table: " + p.skipped + " row" + (p.skipped === 1 ? "" : "s") + " could not be read as a cohort with a starting size.", "Each row: a cohort name, then period 0 (or a size column), then the later periods. Numbers only.");
  if (p.gaps) throw inputError("table: " + p.gaps + " row" + (p.gaps === 1 ? " has" : "s have") + " a blank cell followed by more numbers.", "A blank means \"not reached yet\", so nothing can follow it in the same row.");
  if (!p.cohorts.length) throw inputError("table: no cohorts could be read.");
  if (measure === "customers") p.cohorts.forEach(function (c) {
    if (c.overStated || overSize(c)) throw inputError("table: cohort \"" + c.label + "\" has more customers in a period than it started with" + (c.overStated ? " (a count above its size column)" : "") + ".", "A cohort cannot keep more customers than it started with. If this is revenue, set \"measure\": \"revenue\".");
  });
  return p;
}

// customers: [{ id, start, end }], one per customer; end left out or null while still a customer.
function readCustomerList(list, asOf) {
  if (!Array.isArray(list) || !list.length) throw inputError("\"customers\" must be a non-empty list of {\"start\": \"YYYY-MM-DD\", \"end\": \"YYYY-MM-DD\" or null}.");
  var asOfD = null;
  if (asOf != null) {
    asOfD = typeof asOf === "string" ? parseDate(asOf) : undefined;
    if (!asOfD) throw inputError("\"asOf\" must be a date such as \"2026-04-30\" (got " + got(asOf) + ").");
  }
  var rows = ["start,end"];
  list.forEach(function (c, i) {
    var where = "customers[" + i + "]: ";
    if (!isObj(c)) throw inputError(where + "each customer must be a JSON object (got " + got(c) + ").");
    checkFields(c, CUSTOMER_FIELDS, where);
    if (c.id != null && typeof c.id !== "string" && !isNum(c.id)) throw inputError(where + "\"id\" must be text or a number.");
    var s = typeof c.start === "string" ? parseDate(c.start) : undefined;
    if (!s) throw inputError(where + "\"start\" must be a date such as \"2026-01-14\" (got " + got(c.start) + ").", "Dates are read as YYYY-MM-DD, YYYY-MM or MM/DD/YYYY, for the years 1900 to 2199.");
    var e = null;
    if (c.end != null && c.end !== "") {
      e = typeof c.end === "string" ? parseDate(c.end) : undefined;
      if (!e) throw inputError(where + "\"end\" must be a date or null (got " + got(c.end) + ").", "Leave \"end\" out, or set it to null, for a customer who has not left.");
      if (e.t < s.t) throw inputError(where + "ends (" + clean(c.end, 40) + ") before it starts (" + clean(c.start, 40) + ").", "Check whether start and end are swapped.");
    }
    if (asOfD && s.t > asOfD.t) throw inputError(where + "starts (" + clean(c.start, 40) + ") after \"asOf\" (" + clean(asOf, 40) + ").", "Move \"asOf\" later, or leave this customer out.");
    rows.push(c.start.trim() + "," + (e ? c.end.trim() : ""));
  });
  return parseCustomers(rows.join("\n"), { asOf: asOfD ? asOf.trim() : undefined });
}

// events: [{ customer, date, amount }], one per payment or activity; log: the same as text.
// Anything the page would leave out is an error here, except rows after "asOf" and the part
// period at the end, which are cut-offs, not bad data, and are reported as findings.
function readEventList(list, measure, period, asOf) {
  if (!Array.isArray(list) || !list.length) throw inputError("\"events\" must be a non-empty list of {\"customer\": \"C-1\", \"date\": \"YYYY-MM-DD\"" + (measure === "revenue" ? ", \"amount\": 29" : "") + "}.");
  var rows = ["customer,date" + (measure === "revenue" ? ",amount" : "")];
  list.forEach(function (x, i) {
    var where = "events[" + i + "]: ";
    if (!isObj(x)) throw inputError(where + "each event must be a JSON object (got " + got(x) + ").");
    checkFields(x, EVENT_FIELDS, where);
    if (!(typeof x.customer === "string" && x.customer.trim()) && !isNum(x.customer)) throw inputError(where + "\"customer\" must be text or a number that names the customer (got " + got(x.customer) + ").");
    if (/[,"\n\r]/.test(String(x.customer))) throw inputError(where + "\"customer\" cannot contain a comma, a quote or a line break (got " + got(x.customer) + ").");
    if (typeof x.date !== "string" || !parseDate(x.date)) throw inputError(where + "\"date\" must be a date such as \"2026-01-14\" (got " + got(x.date) + ").", "Dates are read as YYYY-MM-DD, YYYY-MM or MM/DD/YYYY, for the years 1900 to 2199.");
    if (measure === "revenue") {
      if (!isNum(x.amount)) throw inputError(where + "\"amount\" must be a number for revenue (got " + got(x.amount) + ").");
      if (x.amount < 0) throw inputError(where + "\"amount\" is " + got(x.amount) + ". Refunds and credits are not read.", "Net a refund into the payment it refunds, or leave it out.");
      if (x.amount > MAX_FIGURE) throw inputError(where + "\"amount\" is over " + fmtAmt(MAX_FIGURE) + ", the largest figure this engine reads.");
    } else if (x.amount != null && !isNum(x.amount)) throw inputError(where + "\"amount\" must be a number when given (got " + got(x.amount) + ").");
    rows.push(String(x.customer).trim() + "," + x.date.trim() + (measure === "revenue" ? "," + x.amount : ""));
  });
  return readLog(rows.join("\n"), measure, period, asOf);
}
function readLog(text, measure, period, asOf) {
  if (typeof text !== "string" || !text.trim()) throw inputError("\"log\" must be the log as text (CSV or tab-separated): one row per payment or activity, with a customer and a date" + (measure === "revenue" ? " and an amount" : "") + ".");
  if (asOf != null && (typeof asOf !== "string" || !parseDate(asOf))) throw inputError("\"asOf\" must be a date such as \"2026-04-30\" (got " + got(asOf) + ").");
  var p = parseEvents(text, { measure: measure, period: period, asOf: asOf });
  if (p.noAmountColumn) throw inputError("log: revenue needs an amount column, and none was found.", "Head it amount, total or revenue, or put it third after the customer and the date.");
  if (p.tooLong) return p;   // analyse() says so, in the words the page uses too
  var bad = [["unreadable", "had a date" + (measure === "revenue" ? " or an amount" : "") + " that could not be read"], ["noCustomer", "had no customer"], ["noAmount", "had no amount"], ["negative", "had a negative amount (refunds are not read)"]];
  bad.forEach(function (b) { if (p[b[0]]) throw inputError("log: " + p[b[0]] + " row" + (p[b[0]] === 1 ? "" : "s") + " " + b[1] + ".", "Fix or remove them: this reader refuses rows the browser tool would leave out."); });
  if (!p.used) throw inputError("log: no rows on or before the as-of date could be read.");
  if (!p.cohorts.length) throw inputError("log: no " + period + " has ended by " + p.asOf + ", so there is no cohort to read yet.", "Set \"asOf\" to the last day of a " + period + ", or add older rows.");
  return p;
}

// The headline, the tool rules, the sources and AAJ's view, added to an analysis. run() calls it,
// and so does the browser tool, which reads pasted text leniently and so cannot go through run().
// r.period must be set first.
function describe(r, info) {
  info = info || {};
  var flatPts = r.flatPts;
  r.headline = r.flattening
    ? "Retention levels off at about " + fmtPct(r.flattening.level) + " from " + r.period + " " + r.flattening.period
    : (r.lastReliable >= 3 ? "Retention has not levelled off yet" : "Too little history to tell whether retention levels off");
  r.compareAsked = info.comparePeriod || null;
  r.sources = SOURCES;
  r.rules = RULES;
  r.view = [];
  if (r.flattening) r.view.push("In AAJ's view, a curve that levels off is a base to build on: from " + r.period + " " + r.flattening.period + " each " + r.period + " moves less than " + ptsText(flatPts) + " of the starting cohort, so what you acquire adds to a base that keeps.");
  else if (r.lastReliable >= FLAT_MIN_AFTER + 1 && r.curve[r.lastReliable] < r.curve[r.lastReliable - 1]) r.view.push("In AAJ's view, fix retention before buying more acquisition: while the curve keeps falling, more customers in only fills a leaking bucket faster.");
  if (r.layers) layerReadout(r);
  r.view.push("The levelling-off threshold (" + ptsText(flatPts) + " per " + r.period + "), the " + MIN_COHORTS + "-cohort minimum and the " + FLAT_MIN_AFTER + " later " + r.period + "s it is judged over are tool rules, AAJ's choices, not benchmarks.");
  return r;
}

// A count or an amount as people write it: thousands commas, up to two decimals.
function fmtAmt(v) {
  var neg = v < 0, x = Math.round(Math.abs(v) * 100) / 100, whole = Math.floor(x + 1e-9), cents = Math.round((x - whole) * 100);
  return (neg && x > 0 ? "-" : "") + String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (cents ? "." + (cents < 10 ? "0" : "") + cents : "");
}
// The sentences under the layer cake, as r.layerReadout: where the latest period comes from, how
// that has moved, and what earlier cohorts and new ones each did to the total. Every figure is
// from r.layers, which this leaves as analyse() returned it.
function layerReadout(r) {
  var L = r.layers, w = r.period, what = r.measure === "revenue" ? "revenue" : "customers", out = r.layerReadout = [];
  if (!L.ok) { out.push("Not split into new and earlier cohorts: " + LAYER_WHY[L.reason] + "."); return; }
  var P = L.periods, n = P.length, z = P[n - 1];
  if (n < 2) { out.push("Only one " + w + ", so no earlier cohort to split it from."); return; }
  var of = r.measure === "revenue" ? " of " + fmtAmt(z.total) + " in revenue" : " of " + fmtAmt(z.total) + " customers";
  out.push("In " + z.label + ", " + fmtAmt(z.fromEarlier) + of + " (" + fmtPct(z.earlierShare) + ") come from cohorts that started before it" +
    (z.newCohort ? "; the " + z.label + " cohort brings the other " + fmtAmt(z.fromNew) + "." : ". No new cohort started in it."));
  var a = P[1];
  if (a.earlierShare !== null && z.earlierShare !== null && n > 2) {
    var d = parseFloat(fmtPct(z.earlierShare)) - parseFloat(fmtPct(a.earlierShare));   // as printed, so "rose" never joins two equal figures
    out.push("The share from earlier cohorts " + (d > 0 ? "rose from " : d < 0 ? "fell from " : "stayed at about ") + fmtPct(a.earlierShare) + (d ? " in " + a.label + " to " + fmtPct(z.earlierShare) + " in " + z.label : " from " + a.label + " to " + z.label) + ".");
  }
  var span = P.slice(1), net = 0, added = 0, a0 = P[0];
  span.forEach(function (x) { net += x.earlierChange; added += x.fromNew; });
  // Customers a period on average: whole numbers from 10 up, one decimal below, so a small model still reads.
  var avg = function (v) {
    var x = Math.abs(v) / span.length, t = what !== "customers" ? fmtAmt(x) : x >= 10 ? fmtAmt(Math.round(x)) : String(Math.round(x * 10) / 10);
    return t === "0" && x > 0 ? (what !== "customers" ? "under 0.01" : "under 0.1") : t;
  };
  var t0 = fmtAmt(a0.total), tz = fmtAmt(z.total), netR = Math.round(net * 100) / 100;   // judged as printed
  out.push("From " + a0.label + " to " + z.label + " the total " + (t0 === tz ? "held at " : z.total > a0.total ? "grew from " + t0 + " to " : "shrank from " + t0 + " to ") + tz +
    ": new cohorts added " + fmtAmt(added) + " and earlier cohorts " + (netR < 0 ? "lost a net " + fmtAmt(-netR) : netR > 0 ? "gained a net " + fmtAmt(netR) : "neither gained nor lost") + ". That is " + (what === "customers" ? "about " : "") +
    avg(added) + " a " + w + " in" + (netR ? " and " + avg(net) + " a " + w + " " + (netR < 0 ? "out" : "added by earlier cohorts") : "") + ", on average.");
  if (L.cut) out.push("The table goes on past " + z.label + ", but it has no cohort after it, so the split stops at " + z.label + ": what new cohorts brought in later is not in the table.");
  out.push("In AAJ's view, growth compounds when the layer from earlier cohorts keeps growing. When each " + w + "'s total leans on that " + w + "'s new cohort, growth stops when acquisition does.");
}

function fmtPct(v, d) { return v === null || v === undefined ? "-" : (v * 100).toFixed(d === undefined ? 0 : d) + "%"; }

function run(cfg) {
  if (!isObj(cfg)) throw inputError("The config must be a JSON object.");
  checkFields(cfg, RUN_FIELDS, "");
  var given = ["cohorts", "table", "customers", "events", "log"].filter(function (k) { return cfg[k] != null; });
  if (given.length !== 1) throw inputError(given.length ? "Give one input: \"cohorts\", \"table\", \"customers\", \"events\" or \"log\", not " + given.join(" and ") + "." : "Give the data: \"cohorts\" (a list), \"table\" (text), \"customers\" (one row per customer), or \"events\" or \"log\" (one row per payment or activity).", "Run --help for the schema.");
  var source = given[0];
  var measure = oneOf(cfg.measure, ["customers", "revenue"], "measure", "customers");
  var unit = oneOf(cfg.unit, ["count", "percent"], "unit", "count");
  var word = oneOf(cfg.period, PERIOD_WORDS, "period", "month");
  if (source === "customers") {
    if (measure !== "customers") throw inputError("A customer list measures customers; leave \"measure\" out or set it to \"customers\".");
    if (cfg.unit != null) throw inputError("\"unit\" is for \"cohorts\" and \"table\"; a customer list is counted, not given in percent.");
    if (cfg.period != null && word !== "month") throw inputError("A customer list is grouped into monthly cohorts; leave \"period\" out or set it to \"month\".");
  } else if (source === "events" || source === "log") {
    if (cfg.unit != null) throw inputError("\"unit\" is for \"cohorts\" and \"table\"; a log is counted from its rows.");
  } else if (cfg.asOf != null) throw inputError("\"asOf\" is only for a customer list or a log.");
  var flatPts = FLAT_PTS_DEFAULT;
  if (cfg.flatPts != null) {
    if (!isNum(cfg.flatPts) || cfg.flatPts < 0.01 || cfg.flatPts >= 100) throw inputError("\"flatPts\" must be a number of percentage points from 0.01 to under 100 (got " + got(cfg.flatPts) + ").", "2 means a period that moves less than 2 points of the starting cohort counts as flat.");
    flatPts = cfg.flatPts;
  }
  var opts = { measure: measure, flatPts: flatPts };
  if (cfg.comparePeriod != null) {
    if (!isNum(cfg.comparePeriod) || cfg.comparePeriod < 1 || cfg.comparePeriod > MAX_PERIODS || Math.floor(cfg.comparePeriod) !== cfg.comparePeriod) throw inputError("\"comparePeriod\" must be a whole number from 1 to " + MAX_PERIODS + " (got " + got(cfg.comparePeriod) + ").");
    opts.comparePeriod = cfg.comparePeriod;
  }
  var parsed = source === "cohorts" ? readCohorts(cfg.cohorts, unit, measure)
    : source === "table" ? readTableText(cfg.table, unit, measure)
    : source === "customers" ? readCustomerList(cfg.customers, cfg.asOf)
    : source === "events" ? readEventList(cfg.events, measure, word, cfg.asOf)
    : readLog(cfg.log, measure, word, cfg.asOf);
  var r = analyse(parsed, opts);
  if (!r.ok) {
    if (r.message) throw inputError((source === "cohorts" ? "" : source + ": ") + r.message, r.hint);
    if (r.error === "no_rows") throw inputError(source === "customers" ? "No customer started on or before \"asOf\"." : "No cohorts could be read.");
    throw inputError("Every cohort has only period 0, its starting size.", "Add at least one later " + word + " to draw a curve.");
  }
  r.label = readText(cfg.label, "", "label");
  var counted = source === "customers" || source === "events" || source === "log";
  r.period = source === "customers" ? "month" : word;
  r.unit = counted ? "count" : unit;
  r.source = source;
  if (counted) r.customers = parsed.customers;
  if (source === "events" || source === "log") r.rows = parsed.used;
  return describe(r, { comparePeriod: opts.comparePeriod });
}
/* ---------------- the result as plain text: what the command line prints and the page copies ---------------- */
function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }
// Why a result has no 95% band (the band needs customer counts with cohort sizes).
function noBandReason(r) {
  return r.measure === 'revenue' ? 'no 95% band for revenue' : (r.source === 'events' || r.source === 'log' ? 'no 95% band for an activity curve' : !r.weighted ? 'no 95% band without cohort sizes' : 'no 95% band for this data');
}

function render(r) {
  const w = r.period, W = cap(w), L = [];
  const many = (n, one) => n + ' ' + one + (n === 1 ? '' : 's');
  const n = r.cohorts.length, K = r.curve.length - 1;
  L.push('Cohort retention curves' + (r.label ? ': ' + r.label : ''));
  L.push(many(n, 'cohort') + ', ' + many(K, w) + ' of history, ' + (r.measure === 'revenue' ? 'revenue retention' : 'customer retention') +
    (r.source === 'customers' ? ' (from ' + many(r.customers, 'customer') + (r.asOf ? ', as of ' + r.asOf : '') + ')' : '') +
    (r.source === 'events' || r.source === 'log' ? ' (from ' + many(r.rows, 'row') + ' for ' + many(r.customers, 'customer') + ', as of ' + r.asOf + ')' : ''));
  L.push('');
  L.push('Result: ' + r.headline);
  L.push('');
  L.push('Key figures');
  const b1 = r.band && r.band[1];
  L.push('  ' + (W + ' 1 retention:').padEnd(30) + fmtPct(r.curve[1]).padStart(6) + '   ' + (b1 ? '95% band ' + fmtPct(b1.lo) + ' to ' + fmtPct(b1.hi) : noBandReason(r)));
  const line = (m) => L.push('  ' + (W + ' ' + m.period + ' retention:').padEnd(30) + fmtPct(m.value).padStart(6) + '   ' + (m.reliable ? 'from ' + m.cohorts + ' cohorts' : 'from ' + m.cohorts + ' cohort' + (m.cohorts === 1 ? '' : 's') + ', fewer than ' + r.rules.MIN_COHORTS + ': read it loosely'));
  r.milestones.filter((m) => m.period > 1 && m.period <= r.lastReliable).forEach(line);
  if (r.lastReliable > 1 && !r.milestones.some((m) => m.period === r.lastReliable)) L.push('  ' + (W + ' ' + r.lastReliable + ' retention:').padEnd(30) + fmtPct(r.curve[r.lastReliable]).padStart(6) + '   the last ' + w + ' at least ' + r.rules.MIN_COHORTS + ' cohorts have reached');
  r.milestones.filter((m) => m.period > 1 && m.period > r.lastReliable).forEach(line);
  if (r.measure === 'revenue') L.push('  ' + ('Revenue over ' + many(r.area.periods, w) + ':').padEnd(30) + (r.area.value.toFixed(1) + 'x').padStart(6) + '   multiples of the first ' + w + "'s revenue, per cohort");
  else L.push('  ' + (W + 's active, first ' + r.area.periods + ':').padEnd(30) + r.area.value.toFixed(1).padStart(6) + '   of the first ' + many(r.area.periods, w) + ', the average customer was around for this many');
  L.push('');
  L.push('Curve (chained average' + (r.band ? ', 95% band over the reliable ' + w + 's' : '') + ')');
  L.push('  ' + W.padStart(7) + '  Average   ' + (r.band ? '95% band'.padEnd(16) : '') + 'Cohorts');
  r.curve.forEach((v, k) => {
    const band = r.band ? (r.band[k] && k <= r.lastReliable && k > 0 ? fmtPct(r.band[k].lo, 1) + ' to ' + fmtPct(r.band[k].hi, 1) : '').padEnd(16) : '';
    L.push('  ' + String(k).padStart(7) + '  ' + fmtPct(v, 1).padStart(7) + '   ' + band + String(r.cohortsAt[k]).padStart(7) + (k > r.lastReliable ? '   fewer than ' + r.rules.MIN_COHORTS + ' cohorts' : '') + (r.flattening && k === r.flattening.period ? '   levels off from here' : ''));
  });
  if (r.flattening) L.push('  Levels off at about ' + fmtPct(r.flattening.level) + ' from ' + w + ' ' + r.flattening.period + ' (the average of ' + w + 's ' + r.flattening.period + ' to ' + r.lastReliable + ', judged over ' + r.flattening.judgedOver + ' later ' + w + 's; the largest move between them is ' + r.flattening.maxMoveText + ' points).');
  L.push('');
  const c = r.compare;
  if (c) {
    L.push('Newer against older cohorts, at ' + w + ' ' + c.period);
    L.push('  ' + ('Older ' + c.older.cohorts + ' (' + c.older.from + ' to ' + c.older.to + '):').padEnd(36) + c.olderRateText.padStart(7) + '   pooled, ' + Math.round(c.older.size).toLocaleString('en-US') + ' at start');
    L.push('  ' + ('Newer ' + c.newer.cohorts + ' (' + c.newer.from + ' to ' + c.newer.to + '):').padEnd(36) + c.newerRateText.padStart(7) + '   pooled, ' + Math.round(c.newer.size).toLocaleString('en-US') + ' at start');
    L.push('  ' + c.verdict + '.');
    L.push('  Difference ' + c.diffText + ' points' + (c.pText ? ' (' + c.pText + ')' : '') + '. ' +
      'Best cohort at ' + w + ' ' + c.period + ': ' + c.best.label + ' (' + c.bestRateText + '); weakest: ' + c.worst.label + ' (' + c.worstRateText + ').' +
      (c.middleLeftOut ? ' The middle cohort is left out so the halves are equal.' : ''));
  } else {
    L.push('Newer against older cohorts');
    L.push('  Not compared: ' + (r.compareAsked ? 'fewer than 4 cohorts reach ' + w + ' ' + r.compareAsked + '.' : 'too few cohorts reach the same ' + w + ' (the comparison needs at least 4).'));
  }
  const lc = r.layers;
  if (lc && lc.ok && lc.periods.length > 1) {
    L.push('Where each ' + w + "'s " + (r.measure === 'revenue' ? 'revenue' : 'customers') + ' come' + (r.measure === 'revenue' ? 's' : '') + ' from');
    const rows = lc.periods.map((x) => [x.label, fmtAmt(x.total), x.newCohort ? fmtAmt(x.fromNew) : '-', fmtAmt(x.fromEarlier), x.earlierShare === null ? '-' : fmtPct(x.earlierShare), x.earlierChange === null ? '-' : (x.earlierChange > 0 ? '+' : '') + fmtAmt(x.earlierChange)]);
    const head = [W, 'Total', 'New cohort', 'Earlier cohorts', 'Earlier share', 'Earlier change'];
    const wd = head.map((h, i) => Math.max(h.length, ...rows.map((x) => x[i].length)));
    const fmtRow = (x) => '  ' + x.map((c, i) => (i ? c.padStart(wd[i]) : c.padEnd(wd[i]))).join('  ');
    L.push(fmtRow(head));
    rows.forEach((x) => L.push(fmtRow(x)));
    L.push('  Earlier change: what the cohorts before a ' + w + ' hold in it, against the whole total the ' + w + ' before.');
    r.layerReadout.forEach((x) => L.push('  - ' + x));
    L.push('');
  } else if (lc && r.layerReadout && r.layerReadout.length) {
    L.push('Where each ' + w + "'s " + (r.measure === 'revenue' ? 'revenue' : 'customers') + ' come' + (r.measure === 'revenue' ? 's' : '') + ' from');
    r.layerReadout.forEach((x) => L.push('  ' + x));
    L.push('');
  }
  L.push('Findings');
  const CH = { fix: 'Fix', warn: 'Check', info: 'Note' };
  if (r.findings.length) r.findings.forEach((f) => L.push('  [' + CH[f.level] + '] ' + f.text));
  else L.push('  Nothing to flag: every row was read, and the curve has enough cohorts behind it to judge.');
  L.push('');
  L.push("AAJ's view");
  r.view.forEach((v) => L.push('  - ' + v));
  L.push('');
  L.push('Sources');
  const S = r.sources;
  L.push('  Curve: ' + S.kaplanMeier.who + ', "' + S.kaplanMeier.title + '", ' + S.kaplanMeier.where + '.');
  if (r.band) L.push('  95% band: ' + S.greenwood.who + ', "' + S.greenwood.title + '", ' + S.greenwood.where + '.');
  if (c && c.test) {
    L.push('  Newer vs older: ' + S.twoProportion.who + ', "' + S.twoProportion.title + '": ' + S.twoProportion.url);
    L.push('  p-value: ' + S.normalTail.who + ', ' + S.normalTail.title + ', ' + S.normalTail.where + '.');
  }
  return L.join('\n');
}
/* aaj:core:end */

/* ─────────────────────────── cli ─────────────────────────── */
// Example Co. is fictional; every number here is invented for the demo. These are the
// twelve monthly cohorts the browser tool's "Load sample data" button loads (sampleTable(11)).
const DEMO = {
  label: 'Example Co., customers by signup month',
  measure: 'customers',
  period: 'month',
  cohorts: [
    { label: '2025-10', values: [141, 101, 79, 66, 60, 54, 49, 49, 49, 48, 48, 48] },
    { label: '2025-11', values: [130, 95, 74, 60, 54, 50, 48, 47, 47, 45, 45] },
    { label: '2025-12', values: [149, 108, 87, 73, 66, 59, 58, 55, 53, 53] },
    { label: '2026-01', values: [197, 143, 112, 99, 86, 82, 79, 79, 73] },
    { label: '2026-02', values: [181, 136, 106, 89, 80, 79, 74, 73] },
    { label: '2026-03', values: [112, 83, 68, 56, 53, 47, 47] },
    { label: '2026-04', values: [156, 119, 94, 81, 74, 68] },
    { label: '2026-05', values: [168, 126, 104, 89, 82] },
    { label: '2026-06', values: [121, 93, 74, 64] },
    { label: '2026-07', values: [155, 119, 96] },
    { label: '2026-08', values: [124, 95] },
    { label: '2026-09', values: [192] },
  ],
};

function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log(require('fs').readFileSync(__filename, 'utf8').split('*/')[0].replace(/^#!.*\n/, '').replace(/^\/\*/, ''));
    return;
  }
  const isJson = (a) => /^\s*[\[{]/.test(a);
  // A mistyped argument stops the run. It never falls back to the worked example.
  const stray = argv.filter((a) => a !== '--demo' && !/^--input=/.test(a) && !isJson(a));
  if (stray.length) {
    console.error('error: ' + (stray[0].trim() ? 'Unrecognised argument: ' + clean(stray[0], 80) : 'The argument is empty.') + '\n       Give your config as one JSON argument or with --input=file.json.\n\nRun --help for the schema, or --demo for a worked example.');
    process.exit(1);
  }
  const files = argv.filter((a) => /^--input=/.test(a)), inlines = argv.filter(isJson), demo = argv.includes('--demo');
  // One input a run. A second one used to be dropped without a word.
  if (files.length + inlines.length + (demo ? 1 : 0) > 1) {
    console.error('error: Give one input: --demo, --input=file.json, or one JSON argument.\n       A shell splits JSON at its spaces unless the whole of it sits inside single quotes.\n\nRun --help for the schema, or --demo for a worked example.');
    process.exit(1);
  }
  let cfg;
  if (files.length) {
    const path = files[0].slice('--input='.length);
    let text;
    try { text = require('fs').readFileSync(path, 'utf8'); }
    catch (e) { console.error('error: Could not read the file ' + clean(path, 200) + '.'); process.exit(1); }
    try { cfg = JSON.parse(text); }
    catch (e) { console.error('error: ' + clean(path, 200) + ' is not valid JSON. Run --help for the schema.'); process.exit(1); }
  } else if (inlines.length) {
    try { cfg = JSON.parse(inlines[0]); }
    catch (e) { console.error('error: Invalid JSON. Run --help for the schema.'); process.exit(1); }
  } else {
    cfg = DEMO;
    console.log('(' + (demo ? 'demo' : 'no config, so a demo') + ': Example Co., a fictional company, with invented numbers)\n');
  }
  try { console.log(render(run(cfg))); }
  catch (e) {
    if (!e.isInputError) throw e;
    console.error('error: ' + e.message);
    if (e.hint) console.error('       ' + e.hint);
    console.error('\nRun --help for the schema, or --demo for a worked example.');
    process.exit(1);
  }
}

if (require.main === module) main();

module.exports = { clean, got, pText, ptsDiff, ratePair, underText, atLeastText, MAX_PERIODS, MAX_FIGURE, MAX_RATE, LABEL_MAX, run, describe, render, analyse, parseTable, parseCustomers, parseEvents, parseDate, chain, flattening, compareCohorts, sampleTable, sampleLog, mulberry32, fmtPct,
  periodIndex, periodLabel, layerCake, fmtAmt, SOURCES, RULES, MIN_COHORTS, FLAT_PTS_DEFAULT, FLAT_MIN_AFTER, MILESTONES, DEMO };
