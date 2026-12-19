#!/usr/bin/env node
/*
 * AAJ Product-Market Fit Score: engine
 * Part of the "product-market-fit" Agent Skill.
 *
 * Reads a product-market fit survey and says whether it shows fit. The survey asks
 * "How would you feel if you could no longer use the product?" The engine counts the
 * people who answer "very disappointed", gives that share with its range, and reads the
 * range against Sean Ellis's 40% line. It says when there are too few answers to read,
 * and how many answers would settle a reading that sits on the line. Given segment columns,
 * it reads each segment the same way and names the segments that stand clearly above or
 * below everyone else. Given themes for the open answers, it finds the main benefit the very
 * disappointed name and what holds back the somewhat disappointed who name it too. Given a
 * date or wave column, or earlier surveys' counts, it tests each change over time for noise.
 * It hands the strongest segment and the main benefit to the beachhead-segment-selection and
 * positioning-statement skills. The free browser tool
 * (aajconsult.com/tools/product-market-fit-scorer) runs this same code.
 *
 * It reads raw answers: one row per person, as a survey tool exports them (Google Forms,
 * Typeform, SurveyMonkey, Formbricks or any other). Or it reads the four counts.
 *
 * Usage
 *   node pmf-score.js                         # demo: Example Co., a fictional company, invented answers
 *   node pmf-score.js '<json-config>'         # your own answers (see below)
 *   node pmf-score.js --json '<json>'         # the result as JSON
 *   node pmf-score.js --help
 *   One input a run: the demo or one JSON argument.
 *
 * Config (JSON): give "rows" (with "columns") or "counts", not both.
 *
 *   {
 *     "product": "Example Co.",               // optional label, one line
 *     "confidence": 95,                       // optional: 90, 95 (default) or 99
 *
 *     "columns": ["Submitted", "How would you feel if you could no longer use Example Co.?",
 *                 "How often have you used Example Co. in the last two weeks?"],
 *     "rows": [["2026-12-01", "Very disappointed", "Every day"], ...],
 *                                             // one row per person, each cell text or a number
 *     "fitColumn": 1,                         // optional: the column with the fit answer, by its
 *                                             // number (the first column is 0) or its header. Left
 *                                             // out, it is the one column whose header names
 *                                             // disappointment, or whose answers read as fit answers
 *     "recentUse": { "column": 2,             // optional: score only the people who used the
 *                    "keep": ["Every day", "A few times a week"] },   // product recently
 *     "answers": { "Muy decepcionado": "very" },
 *                                             // optional: your own wording for an answer, mapped
 *                                             // to "very", "somewhat", "not" or "none"
 *     "history": { "waves": [{ "label": "June 2026", "very": 9, "somewhat": 27, "not": 14 }],
 *                  "current": "December 2026" },
 *                                             // optional, with rows or counts: earlier surveys' counts,
 *                                             // oldest first, read before this survey as waves over time
 *     "segments": ["Which best describes your role?"],
 *                                             // optional: up to 5 columns to cut the score by, by
 *                                             // number or header; each with up to 50 different answers
 *     "reasons": { "benefitColumn": "What is the main benefit you receive from Example Co.?",
 *                  "benefitThemes": [{ "name": "Saves time", "words": ["time", "hour*", "fast*"] }],
 *                  "improveColumn": "How can we improve Example Co. for you?",
 *                  "improveThemes": [{ "name": "Mobile app", "words": ["mobile", "phone", "app"] }],
 *                  "draft": false },
 *                                             // optional, with rows: themes for the open answers,
 *                                             // each a name and up to 30 words or phrases; "draft":
 *                                             // true when an AI you ran drafted the themes
 *     "waves": { "column": 0, "by": "month", "dates": "mdy" },
 *                                             // optional, with rows: a date column read by "month" or
 *                                             // "quarter", or a column of wave names read by "answer";
 *                                             // "dates" ("mdy" or "dmy") only when the order is unclear
 *
 *     "counts": { "very": 48, "somewhat": 61, "not": 27, "none": 6 }
 *                                             // instead of rows: whole numbers; "none" is optional
 *   }
 *
 *   The answers read without a map: "Very disappointed"; "Somewhat disappointed" (or mildly,
 *   slightly, a little); "Not disappointed"; and "N/A, I no longer use it" (or "I don't use
 *   it"). Case, spaces and end punctuation are ignored. A blank answer is left out and
 *   counted. Any other answer stops the run and names it, so nothing is guessed.
 *   recentUse.keep lists the answers in that column that count as recent use, read the same
 *   way. People with any other answer there are left out of the score and counted.
 *   A segment is one answer in a segment column, with case and spaces ignored. A blank answer
 *   there is its own group, "(no answer)", which is shown but never read as a segment.
 *   A theme's words match whole words, case ignored, and a trailing * matches any ending
 *   ("integrat*"). An answer counts for every theme whose words it uses. No AI reads the answers.
 *   Dates read as 2026-12-01, 12/1/2026 (month first unless a value shows otherwise, or
 *   "dates": "dmy"), Dec 1, 2026, or December 2026. A history label that is also a wave of this
 *   survey is refused, so no survey is counted twice. Without "waves", this survey is the last
 *   wave, named by history.current ("This survey" when left out).
 *
 * Limits
 *   Up to 50,000 rows and 200 columns. A cell is text of up to 2,000 characters or a number.
 *   Up to 5 segment columns, each with up to 50 different answers. Up to 12 themes a question,
 *   each with up to 30 words of up to 60 characters. Up to 24 waves, saved ones included.
 *   Counts are whole numbers from 0 to 1,000,000,000. A label is one line of up to 80 characters.
 *
 * Method
 *   scored            = very + somewhat + not      (people who no longer use it are left out)
 *   fit share         = very / scored
 *   range             = the Wilson score interval on that share, at the confidence given
 *                       (z = 1.645, 1.960 or 2.576, as in the customer-survey-design engine)
 *   The reading, against the line at 40%:
 *     fewer than 40 scored answers    "Too few answers to read"
 *     the whole range at 40% or above "Above the 40% line"
 *     the whole range below 40%       "Below the 40% line"
 *     the range crosses 40%           "Around the 40% line"
 *   To settle a reading on the line, the engine finds the smallest number of answers at
 *   which the range at the same share would sit wholly on one side of 40%.
 *
 *   By segment, for each segment column:
 *     each segment         its share, its Wilson range and its reading, as above; fewer than
 *                          40 scored answers is "Too few answers to read"
 *     against the rest     each segment with 40 answers, when the rest also have 40, is set
 *                          against everyone else scored: the difference in share with its
 *                          range (Newcombe's hybrid score interval). Wholly above 0 is "Clearly
 *                          above the rest", wholly below 0 "Clearly below the rest"
 *     several segments     with k segments set against the rest in one column, each range uses
 *                          z for a two-sided level of (100 - confidence) / k percent (Bonferroni),
 *                          so one segment does not stand out by chance; with one, the z above.
 *                          Two segments that hold every scored answer are one comparison
 *     strongest            the segment with 40 answers and the highest share
 *
 *   Why they would miss it, from the themes:
 *     main benefit         the benefit theme the most very disappointed users name, with its
 *                          share of those who answered and its Wilson range; clearly the main
 *                          benefit when its range sits wholly above the next theme's
 *     sharers              the somewhat disappointed whose benefit answer names the main benefit
 *     holds them back      the improvement theme the most sharers name, with its share, range
 *                          and up to 3 quotes
 *
 *   Over time, saved surveys first, then this survey's waves:
 *     each wave            its share, its Wilson range and its reading, as above
 *     each change          each wave with 40 answers against the wave before it: the difference
 *                          with Newcombe's range. Wholly above 0 is "rose beyond noise", wholly
 *                          below 0 "fell beyond noise", otherwise no clear change
 *     several changes      with k changes, each range uses z for a two-sided level of
 *                          (100 - confidence) / k percent (Bonferroni)
 *
 * Rules and where they come from
 *   The 40% line is Sean Ellis's: he defines product/market fit as at least 40% of active
 *   users saying they would be "very disappointed" if they could no longer use the product.
 *   The floor of 40 answers follows Superhuman, which found about 40 respondents give a
 *   directionally correct result. Leaving out people who no longer use the product, and
 *   reading the line against the range rather than the share alone, are AAJ's choices. So are
 *   the segment rules: the same floor of 40 answers for a segment, the rest as the comparison,
 *   and the Bonferroni bar. Superhuman read the main benefit its very disappointed users named,
 *   then what held back the somewhat disappointed who named it, and split its roadmap between
 *   the two. Calling a theme clearly the main benefit only when its range clears the next one,
 *   and testing each change over time with the same floor and bar, are AAJ's rules.
 *
 * What it leaves out, on purpose
 *   It does not collect answers: it reads an export. It does not choose who was asked, and a
 *   survey sent to fans reads high. It cuts by columns in the export, not by product usage
 *   data. It codes open answers only by your themes' words, so answers in other words stay
 *   uncoded and are counted. It cannot check how a saved earlier survey was asked.
 *
 * Sources
 *   Sean Ellis, "When Should a Startup Start Charging?", Startup Marketing Blog, September 2, 2009
 *   First Round Review, "How Superhuman Built an Engine to Find Product/Market Fit" (Rahul Vohra)
 *   E. B. Wilson, "Probable Inference, the Law of Succession, and Statistical Inference",
 *   Journal of the American Statistical Association, 1927
 *   R. G. Newcombe, "Interval Estimation for the Difference Between Independent Proportions:
 *   Comparison of Eleven Methods", Statistics in Medicine, 1998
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

var LINE = 0.40, FLOOR = 40, MAX_ROWS = 50000, MAX_COLUMNS = 200, MAX_CELL = 2000, MAX_COUNT = 1e9, LABEL_MAX = 80, SETTLE_MAX = 10000000;
var MAX_SEGMENT_COLUMNS = 5, MAX_SEGMENT_VALUES = 50, NO_ANSWER = "(no answer)";
var MAX_THEMES = 12, MAX_WORDS = 30, WORD_MAX = 60, QUOTE_MAX = 200, QUOTES = 3, MAX_WAVES = 24, NO_DATE = "(no date)";
var Z = { 90: 1.645, 95: 1.960, 99: 2.576 };
var FIELDS = ["product", "confidence", "columns", "rows", "fitColumn", "recentUse", "answers", "segments", "reasons", "waves", "history", "counts"];
var REASON_FIELDS = ["benefitColumn", "benefitThemes", "improveColumn", "improveThemes", "draft"], THEME_FIELDS = ["name", "words"], WAVE_FIELDS = ["column", "by", "dates"];
var HISTORY_FIELDS = ["waves", "current"], SAVED_FIELDS = ["label", "very", "somewhat", "not", "none"], THIS_SURVEY = "This survey";
var MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
var COUNT_FIELDS = ["very", "somewhat", "not", "none"];
var USE_FIELDS = ["column", "keep"];
var KINDS = ["very", "somewhat", "not", "none"];
var KIND_LABEL = { very: "Very disappointed", somewhat: "Somewhat disappointed", not: "Not disappointed", none: "No longer use it" };
var LEVELS = { few: "Too few answers to read", above: "Above the 40% line", around: "Around the 40% line", below: "Below the 40% line" };
var VS_REST = { above: "Clearly above the rest", below: "Clearly below the rest", same: "Not clearly different from the rest" };
var SOURCES = {
  line: "Sean Ellis, \"When Should a Startup Start Charging?\", Startup Marketing Blog, 2009",
  floor: "First Round Review, \"How Superhuman Built an Engine to Find Product/Market Fit\"",
  difference: "R. G. Newcombe, Statistics in Medicine, 1998"
};
var SUPERHUMAN_SPLIT = "Superhuman read the main benefit its very disappointed users named, then asked the somewhat disappointed users who named the same benefit what held them back, and spent half its roadmap on each (First Round Review).";

function inputError(message, hint) { var e = new Error(message); e.isInputError = true; if (hint) e.hint = hint; return e; }
function shown(v, n) { var s = String(v).replace(/\s+/g, " ").trim(); return s.length > n ? s.slice(0, n - 3) + "..." : s; }
function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
function pct(x) { var v = Math.round(x * 1000) / 10; return (v === 0 ? 0 : v) + "%"; }
function count(n) { return Math.round(n).toLocaleString("en-US"); }
function people(n, one, many) { return count(n) + " " + (n === 1 ? one : many); }

// An answer, read for its meaning: case, spaces, quotes and end punctuation do not matter.
function norm(v) {
  return String(v).toLowerCase().replace(/[\u2018\u2019\u02bc`]/g, "'").replace(/[\u201c\u201d"]/g, "").replace(/[\u2013\u2014]/g, "-")
    .replace(/\s+/g, " ").trim().replace(/^[\s.,;:!?()\[\]-]+|[\s.,;:!?()\[\]-]+$/g, "");
}
// Built-in wording. "none" is checked first, then "not", so "not disappointed" is never read as "very".
function kindOf(text) {
  var s = norm(text);
  if (s === "") return "";
  if (/\bno longer use\b|\b(?:don't|do not|dont) use\b|\bnot using\b|\bnot applicable\b|^n\/?a\b|^none$/.test(s)) return "none";
  if (/^not\b|\bnot disappointed\b|\bnot at all disappointed\b|\bnot be disappointed\b/.test(s)) return "not";
  if (/^very\b|\bvery disappointed\b|\bextremely disappointed\b/.test(s)) return "very";
  if (/^(?:somewhat|mildly|slightly|a little|a bit|moderately)\b|\b(?:somewhat|mildly|slightly|a little|a bit|moderately) disappointed\b/.test(s)) return "somewhat";
  return null;
}

function wilson(k, n, z) {
  var p = k / n, z2 = z * z, d = 1 + z2 / n;
  var c = (p + z2 / (2 * n)) / d, h = (z * Math.sqrt(p * (1 - p) / n + z2 / (4 * n * n))) / d;
  return { low: k === 0 ? 0 : Math.max(0, c - h), high: k === n ? 1 : Math.min(1, c + h) };
}
// The range at share p from n answers, with p held as it is (k = p x n need not be whole).
function rangeAt(p, n, z) {
  var z2 = z * z, d = 1 + z2 / n, c = (p + z2 / (2 * n)) / d, h = (z * Math.sqrt(p * (1 - p) / n + z2 / (4 * n * n))) / d;
  return { low: p === 0 ? 0 : Math.max(0, c - h), high: p === 1 ? 1 : Math.min(1, c + h) };
}
// The smallest number of answers at which the range at this share sits wholly on one side of the line.
function settleAt(p, z) {
  if (Math.abs(p - LINE) < 1e-12) return null;
  var clear = function (n) { var r = rangeAt(p, n, z); return p > LINE ? r.low >= LINE : r.high < LINE; };
  if (!clear(SETTLE_MAX)) return { answers: null, beyond: SETTLE_MAX };
  var lo = 1, hi = SETTLE_MAX;
  while (lo < hi) { var mid = Math.floor((lo + hi) / 2); if (clear(mid)) hi = mid; else lo = mid + 1; }
  return { answers: lo, beyond: null };
}
// The standard normal quantile (Acklam's rational approximation, relative error under 1.2e-9).
function zFor(p) {
  var a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  var b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  var c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  var d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  var q, r;
  if (p < 0.02425) { q = Math.sqrt(-2 * Math.log(p)); return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
  if (p > 1 - 0.02425) { q = Math.sqrt(-2 * Math.log(1 - p)); return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
  q = p - 0.5; r = q * q;
  return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}
// The range on the difference between two shares: Newcombe's hybrid score interval (his method 10).
function newcombe(k1, n1, k2, n2, z) {
  var p1 = k1 / n1, p2 = k2 / n2, a = wilson(k1, n1, z), b = wilson(k2, n2, z), d = p1 - p2;
  return { diff: d,
    low: Math.max(-1, d - Math.sqrt((p1 - a.low) * (p1 - a.low) + (b.high - p2) * (b.high - p2))),
    high: Math.min(1, d + Math.sqrt((a.high - p1) * (a.high - p1) + (p2 - b.low) * (p2 - b.low))) };
}
// A segment's key: its answer with case and spaces ignored.
function segKey(v) { return String(v === undefined || v === null ? "" : v).replace(/\s+/g, " ").trim().toLowerCase(); }

function wholeCount(v, at) {
  if (typeof v !== "number" || !isFinite(v)) throw inputError('"' + at + '" must be a number (got ' + shown(JSON.stringify(v), 40) + ").");
  if (v < 0 || v !== Math.floor(v)) throw inputError('"' + at + '" must be a whole number, 0 or more (got ' + v + ").");
  if (v > MAX_COUNT) throw inputError('"' + at + '" is larger than this engine takes: at most 1,000,000,000 (got ' + v + ").");
  return v;
}
function label(v, at) {
  if (v === undefined || v === null || v === "") return "";
  if (typeof v !== "string" || /[\r\n\u0000-\u001f\u007f]/.test(v) || v.trim().length > LABEL_MAX) throw inputError('"' + at + '" must be one line of up to 80 characters.');
  return v.trim();
}
function cellText(v, at) {
  if (v === undefined || v === null) return "";
  if (typeof v === "number") { if (!isFinite(v)) throw inputError('"' + at + '" must be text or a number (got ' + String(v) + ")."); return String(v); }
  if (typeof v !== "string") throw inputError('"' + at + '" must be text or a number (got ' + shown(JSON.stringify(v), 40) + ").");
  if (v.length > MAX_CELL) throw inputError('"' + at + '" is longer than 2,000 characters.');
  return v;
}
// A column, by its number (the first is 0) or its header.
function columnOf(v, columns, at) {
  if (typeof v === "number") {
    if (!isFinite(v) || v !== Math.floor(v) || v < 0) throw inputError('"' + at + '" must be a column number, 0 or more, or a header (got ' + v + ").");
    if (v >= columns.length) throw inputError('"' + at + '" is column ' + v + ", but " + (columns.length === 1 ? "there is 1 column, numbered 0." : "there are " + columns.length + " columns, numbered 0 to " + (columns.length - 1) + "."));
    return v;
  }
  if (typeof v === "string" && v.trim()) {
    var want = norm(v), hits = [];
    columns.forEach(function (c, i) { if (norm(c) === want) hits.push(i); });
    if (hits.length === 1) return hits[0];
    if (hits.length > 1) throw inputError('"' + at + '" names a header that ' + hits.length + " columns share: \"" + shown(v, 60) + "\". Give the column's number instead.");
    throw inputError('"' + at + '" names "' + shown(v, 60) + '", which is not one of the headers.', "Headers: " + columns.map(function (c) { return '"' + shown(c, 40) + '"'; }).slice(0, 8).join(", ") + (columns.length > 8 ? ", ..." : "") + ".");
  }
  throw inputError('"' + at + '" must be a column number or a header.');
}

// Open answers and theme words, read for matching: lower case, plain quotes and dashes, single spaces.
function textKey(v) { return String(v === undefined || v === null ? "" : v).toLowerCase().replace(/[\u2018\u2019\u02bc`]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2013\u2014]/g, "-").replace(/\s+/g, " ").trim(); }
function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
// A theme's words as one pattern: whole words or phrases, case ignored; a trailing * matches any ending.
function themePattern(words) {
  var alts = words.map(function (w) { var prefix = /\*$/.test(w), core = escapeRe(w.replace(/\*$/, "")).replace(/ /g, "\\s+"); return core + (prefix ? "[\\p{L}\\p{N}]*" : ""); });
  return new RegExp("(?:^|[^\\p{L}\\p{N}])(?:" + alts.join("|") + ")(?![\\p{L}\\p{N}])", "u");
}
function themesOf(v, at) {
  if (!Array.isArray(v) || !v.length) throw inputError('"' + at + '" must list your themes, each with a name and the words that mark it.', 'For example [{ "name": "Saves time", "words": ["time", "hours", "fast*"] }].');
  if (v.length > MAX_THEMES) throw inputError('"' + at + '" lists ' + v.length + " themes; this engine reads up to 12.");
  var seen = {};
  return v.map(function (t, i) {
    var here = at + "[" + i + "]";
    if (!isObj(t)) throw inputError('"' + here + '" must be an object: { "name": ..., "words": [...] }.');
    Object.keys(t).forEach(function (k) { if (THEME_FIELDS.indexOf(k) < 0) throw inputError('Unknown field "' + here + "." + k + '".', "Allowed: name, words."); });
    var name = label(t.name, here + ".name");
    if (!name) throw inputError('"' + here + '.name" is missing.');
    if (seen[name.toLowerCase()]) throw inputError('"' + at + '" has two themes called "' + shown(name, 40) + '".');
    seen[name.toLowerCase()] = true;
    if (!Array.isArray(t.words) || !t.words.length) throw inputError('"' + here + '.words" must list the words or phrases that mark "' + shown(name, 40) + '".');
    if (t.words.length > MAX_WORDS) throw inputError('"' + here + '.words" lists ' + t.words.length + " words; a theme takes up to 30.");
    var words = t.words.map(function (w, j) {
      if (typeof w !== "string" || /[\r\n\u0000-\u001f\u007f]/.test(w) || w.trim().length > WORD_MAX) throw inputError('"' + here + ".words[" + j + ']" must be one line of up to 60 characters.');
      var k = textKey(w);
      if (!/[\p{L}\p{N}]/u.test(k)) throw inputError('"' + here + ".words[" + j + ']" has no letters or numbers.');
      return k;
    });
    return { name: name, words: words, re: themePattern(words), order: i };
  });
}
function reasonsOf(v, columns, fit) {
  if (!isObj(v)) throw inputError('"reasons" must be an object: { "benefitColumn": ..., "benefitThemes": [...] }.');
  Object.keys(v).forEach(function (k) { if (REASON_FIELDS.indexOf(k) < 0) throw inputError('Unknown field "reasons.' + k + '".', "Allowed: " + REASON_FIELDS.join(", ") + "."); });
  if (v.benefitColumn === undefined || v.benefitColumn === null) throw inputError('"reasons.benefitColumn" is missing.', 'Give the column with the answers to "What is the main benefit you receive from the product?".');
  var bc = columnOf(v.benefitColumn, columns, "reasons.benefitColumn");
  if (bc === fit) throw inputError('"reasons.benefitColumn" is the fit column itself.');
  var out = { benefitColumn: bc, benefitHeader: columns[bc], benefitThemes: themesOf(v.benefitThemes, "reasons.benefitThemes"), improveColumn: null, improveHeader: null, improveThemes: null, draft: false };
  if (v.improveColumn !== undefined && v.improveColumn !== null) {
    var ic = columnOf(v.improveColumn, columns, "reasons.improveColumn");
    if (ic === fit) throw inputError('"reasons.improveColumn" is the fit column itself.');
    if (ic === bc) throw inputError('"reasons.improveColumn" is the benefit column too. Give the column with the answers to "How can we improve the product for you?".');
    out.improveColumn = ic; out.improveHeader = columns[ic];
  }
  if (v.improveThemes !== undefined && v.improveThemes !== null) {
    if (out.improveColumn === null) throw inputError('"reasons.improveThemes" needs "reasons.improveColumn".');
    out.improveThemes = themesOf(v.improveThemes, "reasons.improveThemes");
  }
  if (v.draft !== undefined && v.draft !== null) { if (typeof v.draft !== "boolean") throw inputError('"reasons.draft" must be true or false.'); out.draft = v.draft; }
  return out;
}
// Dates as survey tools export them: 2026-12-01 (with or without a time), 12/1/2026 or 1/12/2026,
// Dec 1, 2026, 1 Dec 2026, December 2026, 2026-12. Day and month order is told from the values.
function dateParts(v) {
  var s = String(v).trim().toLowerCase().replace(/\s+/g, " "), m;
  if ((m = /^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})(?:[t ,].*)?$/.exec(s))) return { y: +m[1], m: +m[2], d: +m[3] };
  if ((m = /^(\d{4})-(\d{1,2})$/.exec(s))) return { y: +m[1], m: +m[2], d: 1 };
  if ((m = /^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})(?:[ ,t].*)?$/.exec(s))) return { a: +m[1], b: +m[2], y: +m[3] };
  var mon = function (w) { for (var i = 0; i < 12; i++) if (w.length >= 3 && MONTHS[i].toLowerCase().indexOf(w.replace(/\.$/, "")) === 0) return i + 1; return 0; };
  if ((m = /^([a-z]{3,9}\.?) (\d{1,2}),? (\d{4})(?:[ ,].*)?$/.exec(s)) && mon(m[1])) return { y: +m[3], m: mon(m[1]), d: +m[2] };
  if ((m = /^(\d{1,2}) ([a-z]{3,9}\.?),? (\d{4})(?:[ ,].*)?$/.exec(s)) && mon(m[2])) return { y: +m[3], m: mon(m[2]), d: +m[1] };
  if ((m = /^([a-z]{3,9}\.?),? (\d{4})$/.exec(s)) && mon(m[1])) return { y: +m[2], m: mon(m[1]), d: 1 };
  return null;
}
function wavesOf(v, columns, fit, rows) {
  if (!isObj(v)) throw inputError('"waves" must be an object: { "column": ..., "by": "month", "quarter" or "answer" }.');
  Object.keys(v).forEach(function (k) { if (WAVE_FIELDS.indexOf(k) < 0) throw inputError('Unknown field "waves.' + k + '".', "Allowed: column, by, dates."); });
  if (v.column === undefined || v.column === null) throw inputError('"waves.column" is missing.', "Give the column with the date of each answer, or the survey wave.");
  var c = columnOf(v.column, columns, "waves.column");
  if (c === fit) throw inputError('"waves.column" is the fit column itself.');
  if (v.by === undefined || v.by === null) throw inputError('"waves.by" is missing.', 'Give "month" or "quarter" for a date column, or "answer" for wave names such as "Wave 1".');
  if (["month", "quarter", "answer"].indexOf(v.by) < 0) throw inputError('"waves.by" must be "month", "quarter" or "answer" (got ' + shown(JSON.stringify(v.by), 20) + ").", '"answer" groups by the column\'s own values, such as "Wave 1".');
  var out = { column: c, header: columns[c], by: v.by, dates: null, assumed: false };
  if (v.dates !== undefined && v.dates !== null) {
    if (v.by === "answer") throw inputError('"waves.dates" goes with "by": "month" or "quarter".');
    if (["mdy", "dmy"].indexOf(v.dates) < 0) throw inputError('"waves.dates" must be "mdy" (12/1/2026 is December 1) or "dmy" (1/12/2026 is December 1).');
    out.dates = v.dates;
  }
  var groups = {}, n = 0;
  if (v.by === "answer") {
    rows.forEach(function (r) { var k = segKey(r[c]); if (k && !groups[k]) { groups[k] = true; n++; } });
    if (n > MAX_WAVES) throw inputError('"' + shown(columns[c], 40) + '" has ' + count(n) + ' different answers, more than the 24 waves this engine compares.', 'If it holds dates, give "by": "month" or "quarter".');
    return out;
  }
  var needD = false, needM = false, slashed = 0;
  rows.forEach(function (r, i) {
    var raw = r[c] === undefined ? "" : String(r[c]).trim();
    if (!raw) return;
    var d = dateParts(raw);
    if (!d) throw inputError('"' + shown(columns[c], 40) + '" has a value that does not read as a date: "' + shown(raw, 40) + '" (rows[' + i + "]).", 'Dates read as 2026-12-01, 12/1/2026, Dec 1, 2026 or December 2026. For wave names such as "Wave 1", give "by": "answer".');
    if (d.a !== undefined) { slashed++; if (d.a > 12) needD = true; if (d.b > 12) needM = true; }
  });
  if (needD && needM) throw inputError('"' + shown(columns[c], 40) + '" mixes day-first and month-first dates, so the months cannot be told apart.');
  if (out.dates === "mdy" && needD) throw inputError('"waves.dates" is "mdy", but "' + shown(columns[c], 40) + '" has a date whose first number is above 12.', 'Give "dates": "dmy".');
  if (out.dates === "dmy" && needM) throw inputError('"waves.dates" is "dmy", but "' + shown(columns[c], 40) + '" has a date whose second number is above 12.', 'Give "dates": "mdy".');
  if (!out.dates && slashed) { out.dates = needD ? "dmy" : "mdy"; out.assumed = !needD && !needM; }
  rows.forEach(function (r, i) {
    var w = waveOf(out, r[c]);
    if (w && (w.m < 1 || w.m > 12 || w.y < 1900 || w.y > 2100)) throw inputError('"' + shown(columns[c], 40) + '" has a date that is not a real month: "' + shown(String(r[c]).trim(), 40) + '" (rows[' + i + "]).");
    if (w && !groups[w.key]) { groups[w.key] = true; n++; }
  });
  if (n > MAX_WAVES) throw inputError('"' + shown(columns[c], 40) + '" spans ' + n + " " + v.by + "s, more than the 24 waves this engine compares.", v.by === "month" ? 'Give "by": "quarter".' : "Give a narrower set of answers.");
  return out;
}
// The wave a cell falls in, or null when it is blank.
function waveOf(W, v) {
  var raw = v === undefined || v === null ? "" : String(v).trim();
  if (!raw) return null;
  if (W.by === "answer") return { key: segKey(raw), label: raw.replace(/\s+/g, " "), sort: null };
  var d = dateParts(raw), y = d.y, m = d.m;
  if (d.a !== undefined) m = W.dates === "dmy" ? d.b : d.a;
  if (W.by === "month") return { key: y + "-" + (m < 10 ? "0" : "") + m, label: (MONTHS[m - 1] || "?") + " " + y, sort: y * 12 + m, y: y, m: m };
  var qn = Math.ceil(m / 3);
  return { key: y + "-Q" + qn, label: "Q" + qn + " " + y, sort: y * 4 + qn, y: y, m: m };
}

// Earlier surveys' counts, oldest first, as the founder kept them.
function historyOf(v) {
  if (!isObj(v)) throw inputError('"history" must be an object: { "waves": [{ "label": ..., "very": ..., "somewhat": ..., "not": ... }] }.');
  Object.keys(v).forEach(function (k) { if (HISTORY_FIELDS.indexOf(k) < 0) throw inputError('Unknown field "history.' + k + '".', "Allowed: waves, current."); });
  if (!Array.isArray(v.waves) || !v.waves.length) throw inputError('"history.waves" must list the earlier surveys, oldest first, each with a label and its counts.', 'For example [{ "label": "June 2026", "very": 9, "somewhat": 27, "not": 14 }].');
  if (v.waves.length > MAX_WAVES - 1) throw inputError('"history.waves" lists ' + v.waves.length + " surveys; with this one, the engine compares up to 24.");
  var seen = {};
  var waves = v.waves.map(function (h, i) {
    var at = "history.waves[" + i + "]";
    if (!isObj(h)) throw inputError('"' + at + '" must be an object of a label and the counts.');
    Object.keys(h).forEach(function (k) { if (SAVED_FIELDS.indexOf(k) < 0) throw inputError('Unknown field "' + at + "." + k + '".', "Allowed: " + SAVED_FIELDS.join(", ") + "."); });
    var lab = label(h.label, at + ".label");
    if (!lab) throw inputError('"' + at + '.label" is missing.', 'Name the survey, such as "June 2026".');
    if (seen[segKey(lab)]) throw inputError('"history.waves" has two surveys called "' + shown(lab, 40) + '".');
    seen[segKey(lab)] = true;
    ["very", "somewhat", "not"].forEach(function (k) { if (h[k] === undefined || h[k] === null) throw inputError('"' + at + "." + k + '" is missing.', "Give 0 if nobody chose it."); });
    var w = { label: lab, very: wholeCount(h.very, at + ".very"), somewhat: wholeCount(h.somewhat, at + ".somewhat"), not: wholeCount(h.not, at + ".not"), none: h.none === undefined || h.none === null ? 0 : wholeCount(h.none, at + ".none") };
    if (!(w.very + w.somewhat + w.not)) throw inputError('"' + at + '" has no answers to score: very, somewhat and not are all 0.');
    return w;
  });
  var current = v.current === undefined || v.current === null ? null : label(v.current, "history.current");
  return { waves: waves, current: current || null };
}

function normalise(cfg) {
  if (!isObj(cfg)) throw inputError("The config must be a JSON object.");
  Object.keys(cfg).forEach(function (k) { if (FIELDS.indexOf(k) < 0) throw inputError('Unknown field "' + k + '".', "Allowed: " + FIELDS.join(", ") + "."); });
  var n = { product: label(cfg.product, "product"), confidence: 95 };
  if (cfg.confidence !== undefined && cfg.confidence !== null) {
    if ([90, 95, 99].indexOf(cfg.confidence) < 0) throw inputError('"confidence" must be 90, 95 or 99 (got ' + shown(JSON.stringify(cfg.confidence), 20) + ").");
    n.confidence = cfg.confidence;
  }
  var hasRows = cfg.rows !== undefined && cfg.rows !== null, hasCounts = cfg.counts !== undefined && cfg.counts !== null;
  if (hasRows && hasCounts) throw inputError('Give "rows" or "counts", not both.');
  if (!hasRows && !hasCounts) throw inputError('Give the answers: "rows" (with "columns"), or "counts".', 'For example { "counts": { "very": 48, "somewhat": 61, "not": 27 } }.');
  if (hasCounts) {
    ["columns", "fitColumn", "recentUse", "answers", "segments", "reasons", "waves"].forEach(function (k) { if (cfg[k] !== undefined && cfg[k] !== null) throw inputError('"' + k + '" goes with "rows", not with "counts".'); });
    if (!isObj(cfg.counts)) throw inputError('"counts" must be an object of very, somewhat, not and none.');
    Object.keys(cfg.counts).forEach(function (k) { if (COUNT_FIELDS.indexOf(k) < 0) throw inputError('Unknown field "counts.' + k + '".', "Allowed: " + COUNT_FIELDS.join(", ") + "."); });
    ["very", "somewhat", "not"].forEach(function (k) { if (cfg.counts[k] === undefined || cfg.counts[k] === null) throw inputError('"counts.' + k + '" is missing.', "Give 0 if nobody chose it."); });
    n.source = "counts";
    n.tally = { very: wholeCount(cfg.counts.very, "counts.very"), somewhat: wholeCount(cfg.counts.somewhat, "counts.somewhat"), not: wholeCount(cfg.counts.not, "counts.not"),
      none: cfg.counts.none === undefined || cfg.counts.none === null ? 0 : wholeCount(cfg.counts.none, "counts.none"), blank: 0, notRecent: 0, rows: null };
    n.history = cfg.history === undefined || cfg.history === null ? null : historyOf(cfg.history);
    return n;
  }
  // Raw answers.
  if (!Array.isArray(cfg.columns)) throw inputError('"columns" must be a list of the headers, one per column.', 'For example ["Submitted", "How would you feel if you could no longer use it?"].');
  if (!cfg.columns.length) throw inputError('"columns" is empty.');
  if (cfg.columns.length > MAX_COLUMNS) throw inputError('"columns" has ' + cfg.columns.length + " headers; this engine reads up to 200.");
  var columns = cfg.columns.map(function (c, i) { return cellText(c, "columns[" + i + "]"); });
  if (!Array.isArray(cfg.rows)) throw inputError('"rows" must be a list of rows, one per person.');
  if (!cfg.rows.length) throw inputError('"rows" is empty.', "Give at least one person's answers.");
  if (cfg.rows.length > MAX_ROWS) throw inputError('"rows" has ' + cfg.rows.length.toLocaleString("en-US") + " rows; this engine reads up to 50,000.", "Give a random sample of the answers.");
  var rows = cfg.rows.map(function (r, i) {
    if (!Array.isArray(r)) throw inputError('"rows[' + i + ']" must be a list of cells.');
    if (r.length > columns.length) throw inputError('"rows[' + i + ']" has ' + r.length + " cells, more than the " + (columns.length === 1 ? "1 column." : columns.length + " columns."));
    return r.map(function (c, j) { return cellText(c, "rows[" + i + "][" + j + "]"); });
  });
  // Your own wording.
  var map = {};
  if (cfg.answers !== undefined && cfg.answers !== null) {
    if (!isObj(cfg.answers)) throw inputError('"answers" must be an object of your wording and what it means.', 'For example { "Muy decepcionado": "very" }.');
    Object.keys(cfg.answers).forEach(function (k) {
      var v = cfg.answers[k];
      if (KINDS.indexOf(v) < 0) throw inputError('"answers" maps "' + shown(k, 40) + '" to ' + shown(JSON.stringify(v), 30) + ".", "Map each answer to \"very\", \"somewhat\", \"not\" or \"none\".");
      if (!norm(k)) throw inputError('"answers" has an empty answer.');
      if (map[norm(k)] && map[norm(k)] !== v) throw inputError('"answers" maps "' + shown(k, 40) + '" two ways.');
      map[norm(k)] = v;
    });
  }
  var read = function (text) { var s = norm(text); if (s === "") return ""; return map[s] || kindOf(text); };
  // The fit column: given, or found by its header, or by its answers.
  var fit, found;
  if (cfg.fitColumn !== undefined && cfg.fitColumn !== null) { fit = columnOf(cfg.fitColumn, columns, "fitColumn"); found = "given"; }
  else {
    var byHead = [];
    columns.forEach(function (c, i) { if (/disappoint|no longer use/.test(norm(c))) byHead.push(i); });
    if (byHead.length === 1) { fit = byHead[0]; found = "header"; }
    else {
      var pool = byHead.length ? byHead : columns.map(function (c, i) { return i; }), byAnswers = [];
      pool.forEach(function (i) {
        var filled = 0, known = 0;
        rows.forEach(function (r) { var k = read(r[i] === undefined ? "" : r[i]); if (k !== "") { filled++; if (k) known++; } });
        if (filled && known === filled) byAnswers.push(i);
      });
      if (byAnswers.length === 1) { fit = byAnswers[0]; found = "answers"; }
      else if (byAnswers.length > 1) throw inputError(byAnswers.length + " columns read as fit answers: " + byAnswers.map(function (i) { return '"' + shown(columns[i], 40) + '"'; }).join(", ") + ".", 'Give "fitColumn": the number of the column to score (the first is 0) or its header.');
      else throw inputError(byHead.length > 1 ? byHead.length + " headers name disappointment, and none holds only fit answers." : "No column reads as the fit question.", 'Give "fitColumn": the number of the column with the answers to "How would you feel if you could no longer use the product?" (the first is 0), or its header.');
    }
  }
  // Recent use.
  var use = null;
  if (cfg.recentUse !== undefined && cfg.recentUse !== null) {
    if (!isObj(cfg.recentUse)) throw inputError('"recentUse" must be an object: { "column": ..., "keep": [...] }.');
    Object.keys(cfg.recentUse).forEach(function (k) { if (USE_FIELDS.indexOf(k) < 0) throw inputError('Unknown field "recentUse.' + k + '".', "Allowed: column, keep."); });
    if (cfg.recentUse.column === undefined || cfg.recentUse.column === null) throw inputError('"recentUse.column" is missing.');
    var uc = columnOf(cfg.recentUse.column, columns, "recentUse.column");
    if (uc === fit) throw inputError('"recentUse.column" is the fit column itself.');
    if (!Array.isArray(cfg.recentUse.keep) || !cfg.recentUse.keep.length) throw inputError('"recentUse.keep" must list the answers that count as recent use.', 'For example ["Every day", "A few times a week"].');
    var keep = {};
    cfg.recentUse.keep.forEach(function (v, i) { var t = cellText(v, "recentUse.keep[" + i + "]"); if (!norm(t)) throw inputError('"recentUse.keep[' + i + ']" is empty.'); keep[norm(t)] = true; });
    use = { column: uc, header: columns[uc], keep: cfg.recentUse.keep.map(function (v) { return String(v); }) };
    var seen = {};
    rows.forEach(function (r) { seen[norm(r[uc] === undefined ? "" : r[uc])] = true; });
    var missing = Object.keys(keep).filter(function (k) { return !seen[k]; });
    if (missing.length === Object.keys(keep).length) throw inputError('No answer in "' + shown(columns[uc], 40) + '" matches "recentUse.keep".', "Copy the answers as they appear in that column.");
    use.keepIndex = keep;
  }
  // Segment columns.
  var segs = [];
  if (cfg.segments !== undefined && cfg.segments !== null) {
    if (!Array.isArray(cfg.segments) || !cfg.segments.length) throw inputError('"segments" must list the columns to cut the score by, each by its number or header.', 'For example ["Which best describes your role?"].');
    if (cfg.segments.length > MAX_SEGMENT_COLUMNS) throw inputError('"segments" lists ' + cfg.segments.length + " columns; this engine cuts by up to 5 at once.");
    cfg.segments.forEach(function (v, i) {
      var c = columnOf(v, columns, "segments[" + i + "]");
      if (c === fit) throw inputError('"segments[' + i + ']" is the fit column itself.');
      if (segs.some(function (s) { return s.column === c; })) throw inputError('"segments" lists "' + shown(columns[c], 40) + '" twice.');
      var distinct = {}, nd = 0;
      rows.forEach(function (r) { var k = segKey(r[c]); if (k && !distinct[k]) { distinct[k] = true; nd++; } });
      if (!nd) throw inputError('"' + shown(columns[c], 40) + '" is blank in every row, so it has no segments to cut by.');
      if (nd > MAX_SEGMENT_VALUES) throw inputError('"' + shown(columns[c], 40) + '" has ' + count(nd) + " different answers, more than the 50 a segment column can have.", "Group its answers into fewer segments first, or cut by another column.");
      segs.push({ column: c, header: columns[c], groups: {}, order: 0 });
    });
  }
  var reasons = cfg.reasons === undefined || cfg.reasons === null ? null : reasonsOf(cfg.reasons, columns, fit);
  var waves = cfg.waves === undefined || cfg.waves === null ? null : wavesOf(cfg.waves, columns, fit, rows);
  var history = cfg.history === undefined || cfg.history === null ? null : historyOf(cfg.history);
  if (history && history.current && waves) throw inputError('"history.current" names this survey, but its "waves" already name each wave.', 'Leave out "history.current".');
  // Count, row by row.
  var tally = { very: 0, somewhat: 0, not: 0, none: 0, blank: 0, notRecent: 0, rows: rows.length }, unknown = [], scoredRows = [];
  rows.forEach(function (r, i) {
    if (use && !use.keepIndex[norm(r[use.column] === undefined ? "" : r[use.column])]) { tally.notRecent++; return; }
    var raw = r[fit] === undefined ? "" : r[fit], k = read(raw);
    if (k === "") { tally.blank++; return; }
    if (!k) { if (unknown.length < 3 && unknown.indexOf(shown(raw, 40)) < 0) unknown.push(shown(raw, 40)); if (tally.firstUnknown === undefined) tally.firstUnknown = i; return; }
    tally[k]++;
    if (k !== "none" && (reasons || waves)) scoredRows.push({ k: k, r: r });
    if (k !== "none") segs.forEach(function (s) {
      var cell = r[s.column] === undefined ? "" : r[s.column], key = segKey(cell), g = s.groups[key];
      if (!g) g = s.groups[key] = { name: key ? String(cell).replace(/\s+/g, " ").trim() : NO_ANSWER, blank: !key, very: 0, somewhat: 0, not: 0, order: s.order++ };
      g[k]++;
    });
  });
  if (unknown.length) throw inputError('The fit column, "' + shown(columns[fit], 50) + '", has answers this engine does not read: ' + unknown.map(function (u) { return '"' + u + '"'; }).join(", ") + " (first in rows[" + tally.firstUnknown + "]).",
    'Map each one in "answers" to "very", "somewhat", "not" or "none".');
  if (use) delete use.keepIndex;
  n.source = "rows"; n.tally = tally; n.column = { index: fit, header: columns[fit], found: found }; n.recentUse = use; n.segments = segs;
  n.reasons = reasons; n.waves = waves; n.history = history; n.scoredRows = scoredRows;
  return n;
}

function levelOf(scored, w) { return scored < FLOOR ? "few" : w.low >= LINE ? "above" : w.high < LINE ? "below" : "around"; }
function q(name, n) { return "\"" + shown(name, n || 60) + "\""; }
function names(list) { return list.length < 2 ? list.join("") : list.slice(0, -1).join(", ") + " and " + list[list.length - 1]; }

// Each segment column: every segment's share and range, each segment with 40 answers set against the rest.
function bySegment(segs, t, scored, z, confidence) {
  return segs.map(function (s) {
    var groups = Object.keys(s.groups).map(function (k) { return s.groups[k]; });
    groups.forEach(function (g) {
      g.scored = g.very + g.somewhat + g.not; g.share = g.very / g.scored;
      var w = wilson(g.very, g.scored, z); g.range = { low: w.low, high: w.high }; g.level = levelOf(g.scored, w); g.vsRest = null;
    });
    groups.sort(function (a, b) { return (a.blank - b.blank) || (b.scored - a.scored) || (a.order - b.order); });
    var compared = groups.filter(function (g) { return !g.blank && g.scored >= FLOOR && scored - g.scored >= FLOOR; });
    // Two segments that hold every scored answer between them are one comparison, seen from both sides.
    var k = compared.length, tests = k === 2 && compared[0].scored + compared[1].scored === scored ? 1 : k;
    var zc = tests > 1 ? zFor(1 - (1 - confidence / 100) / (2 * tests)) : z;
    compared.forEach(function (g) {
      var restVery = t.very - g.very, restScored = scored - g.scored, d = newcombe(g.very, g.scored, restVery, restScored, zc);
      var v = d.low > 0 ? "above" : d.high < 0 ? "below" : "same";
      g.vsRest = { verdict: v, label: VS_REST[v], restShare: restVery / restScored, restScored: restScored, diff: d.diff, low: d.low, high: d.high };
    });
    var readable = groups.filter(function (g) { return !g.blank && g.scored >= FLOOR; });
    var best = null;
    readable.forEach(function (g) { if (!best || g.share > best.share || (g.share === best.share && g.scored > best.scored)) best = g; });
    var few = groups.filter(function (g) { return !g.blank && g.scored < FLOOR; }), blank = groups.filter(function (g) { return g.blank; })[0];
    var where = {
      above: compared.filter(function (g) { return g.vsRest.verdict === "above"; }),
      below: compared.filter(function (g) { return g.vsRest.verdict === "below"; })
    };
    var text = "By \"" + shown(s.header, 60) + "\": ";
    if (!best) text += "no segment has 40 answers yet, so none is read on its own.";
    else {
      text += q(best.name) + " is the strongest segment, at " + pct(best.share) + " (" + confidence + "% range " + pct(best.range.low) + " to " + pct(best.range.high) + "), " +
        { above: "above", around: "around", below: "below" }[best.level] + " the 40% line";
      if (best.vsRest) text += best.vsRest.verdict === "above" ? ", and clearly above the rest (" + pct(best.vsRest.restShare) + ")." : ", but not clearly above the rest (" + pct(best.vsRest.restShare) + ").";
      else text += ".";
      var alsoAbove = where.above.filter(function (g) { return g !== best; });
      if (alsoAbove.length) text += " Also clearly above the rest: " + names(alsoAbove.map(function (g) { return q(g.name) + " (" + pct(g.share) + ")"; })) + ".";
      if (where.below.length) text += " Clearly below the rest: " + names(where.below.map(function (g) { return q(g.name) + " (" + pct(g.share) + ")"; })) + ".";
      if (k && !where.above.length && !where.below.length) text += " No segment stands clearly apart from the rest.";
    }
    if (few.length && best) text += " " + (few.length === 1 ? "1 segment has" : few.length + " segments have") + " fewer than 40 answers and " + (few.length === 1 ? "is" : "are") + " not read on " + (few.length === 1 ? "its" : "their") + " own.";
    if (blank) text += " " + people(blank.scored, "person", "people") + " left it blank.";
    return {
      column: { index: s.column, header: s.header }, compared: k, tests: tests, z: zc,
      groups: groups.map(function (g) { return { name: g.name, blank: g.blank, scored: g.scored, very: g.very, somewhat: g.somewhat, not: g.not, share: g.share, range: g.range, level: g.level, label: LEVELS[g.level], vsRest: g.vsRest }; }),
      strongest: best ? best.name : null, text: text,
      few: few.length
    };
  });
}

function cellAt(r, c) { return r[c] === undefined || r[c] === null ? "" : String(r[c]).replace(/\s+/g, " ").trim(); }
function quoted(s) { return s.length > QUOTE_MAX ? s.slice(0, QUOTE_MAX - 3) + "..." : s; }
// Code each answer by the themes whose words it uses; an answer can count for several themes.
function themeTally(list, col, themes, z, prefer) {
  var out = themes.map(function (t) { return { name: t.name, words: t.words, count: 0, quotes: [], pref: [], re: t.re, order: t.order }; }), uncoded = 0, uncodedQuotes = [];
  list.forEach(function (x) {
    var text = cellAt(x.r, col), key = textKey(text), hit = false;
    out.forEach(function (t) {
      if (!t.re.test(key)) return;
      hit = true; t.count++;
      var bucket = prefer && prefer(x) ? t.pref : t.quotes;
      if (bucket.length < QUOTES && t.pref.concat(t.quotes).map(function (q) { return q.toLowerCase(); }).indexOf(quoted(text).toLowerCase()) < 0) bucket.push(quoted(text));
    });
    if (!hit) { uncoded++; if (uncodedQuotes.length < QUOTES) uncodedQuotes.push(quoted(text)); }
  });
  var n = list.length;
  out.forEach(function (t) { t.quotes = t.pref.concat(t.quotes).slice(0, QUOTES); delete t.pref; t.share = n ? t.count / n : 0; var w = n ? wilson(t.count, n, z) : { low: 0, high: 0 }; t.range = { low: w.low, high: w.high }; });
  out.sort(function (a, b) { return (b.count - a.count) || (a.order - b.order); });
  return { answered: n, themes: out.map(function (t) { return { name: t.name, count: t.count, share: t.share, range: t.range, quotes: t.quotes }; }), uncoded: uncoded, uncodedQuotes: uncodedQuotes, res: out };
}
function themeLine(t, of, conf, who) { return q(t.name) + ", named " + who.replace("#", count(t.count)) + " (" + pct(t.share) + ", " + conf + "% range " + pct(t.range.low) + " to " + pct(t.range.high) + ")"; }
function readReasons(R, rows, z, conf, prefer) {
  var very = rows.filter(function (x) { return x.k === "very"; }), some = rows.filter(function (x) { return x.k === "somewhat"; });
  var answered = very.filter(function (x) { return cellAt(x.r, R.benefitColumn) !== ""; });
  var ben = themeTally(answered, R.benefitColumn, R.benefitThemes, z, prefer);
  var top = ben.res[0] && ben.res[0].count ? ben.res[0] : null, second = ben.res[1] || null;
  var main = top ? { name: top.name, count: top.count, answered: ben.answered, share: top.share, range: top.range, quotes: top.quotes, clear: !second || top.range.low > second.range.high, next: second ? second.name : null } : null;
  var text = "Why they would miss it, from \"" + shown(R.benefitHeader, 60) + "\": ";
  if (!ben.answered) text += "none of the very disappointed answered it.";
  else if (!main) text += "none of the " + count(ben.answered) + " very disappointed answers uses a theme's words.";
  else text += "the main benefit is " + themeLine(main, ben.answered, conf, "by # of the " + people(ben.answered, "very disappointed user who answered", "very disappointed users who answered")) + (second && second.count ? (main.clear ? ", clearly ahead of " + q(second.name) + " (" + pct(second.share) + ")." : ", not clearly ahead of " + q(second.name) + " (" + pct(second.share) + ").") : "; no other theme is named.");
  var hold = null;
  if (main) {
    var sharers = some.filter(function (x) { return top.re.test(textKey(cellAt(x.r, R.benefitColumn))); });
    hold = { name: main.name, somewhat: some.length, sharers: sharers.length, answered: 0, themes: null, uncoded: 0, top: null, quotes: [] };
    text += " Of the " + people(some.length, "somewhat disappointed user", "somewhat disappointed users") + ", " + count(sharers.length) + " also name " + q(main.name) + ".";
    if (R.improveColumn !== null) {
      var said = sharers.filter(function (x) { return cellAt(x.r, R.improveColumn) !== ""; });
      hold.answered = said.length;
      if (R.improveThemes) {
        var imp = themeTally(said, R.improveColumn, R.improveThemes, z, null);
        hold.themes = imp.themes; hold.uncoded = imp.uncoded;
        var t0 = imp.res[0] && imp.res[0].count ? imp.res[0] : null;
        if (t0) { hold.top = { name: t0.name, count: t0.count, share: t0.share, range: t0.range, quotes: t0.quotes }; text += " What holds them back most is " + themeLine(t0, said.length, conf, "in # of their " + people(said.length, "answer", "answers")) + "."; }
        else if (said.length) text += " None of their " + count(said.length) + " answers to \"" + shown(R.improveHeader, 50) + "\" uses a theme's words.";
      } else {
        said.forEach(function (x) { var t = quoted(cellAt(x.r, R.improveColumn)); if (hold.quotes.length < 5 && hold.quotes.map(function (y) { return y.toLowerCase(); }).indexOf(t.toLowerCase()) < 0) hold.quotes.push(t); });
        if (said.length) text += " Read their " + count(said.length) + " answers to \"" + shown(R.improveHeader, 50) + "\"; give improvement themes to count them.";
      }
      if (!said.length) text += " None of them answered \"" + shown(R.improveHeader, 50) + "\".";
    }
  }
  return { benefitColumn: { index: R.benefitColumn, header: R.benefitHeader }, improveColumn: R.improveColumn === null ? null : { index: R.improveColumn, header: R.improveHeader }, draft: R.draft,
    benefit: { answered: ben.answered, of: very.length, themes: ben.themes, uncoded: ben.uncoded, uncodedQuotes: ben.uncodedQuotes }, main: main, holdBack: hold, text: text };
}
function pts(v) { var x = Math.round(v * 1000) / 10; return (x < 0 ? "\u2212" + (-x) : String(x === 0 ? 0 : x)); }
// This survey's waves, from its date or wave column, in order.
function waveGroups(W, rows) {
  var groups = {}, order = 0;
  rows.forEach(function (x) {
    var w = waveOf(W, x.r[W.column]), key = w ? w.key : "";
    var g = groups[key];
    if (!g) g = groups[key] = { label: w ? w.label : NO_DATE, blank: !w, sort: w ? (w.sort === null ? order : w.sort) : Infinity, very: 0, somewhat: 0, not: 0 };
    if (!w || w.sort === null) order++;
    g[x.k]++;
  });
  return Object.keys(groups).map(function (k) { return groups[k]; }).sort(function (a, b) { return a.sort - b.sort; });
}
// Waves in order: each one's share and range, and every change between consecutive waves with 40 answers.
// With several changes, each range uses the z for a two-sided level of (100 - confidence) / k (Bonferroni).
function readTrend(list, z, conf, intro, W, saved) {
  list.forEach(function (g) { g.scored = g.very + g.somewhat + g.not; g.share = g.very / g.scored; var w = wilson(g.very, g.scored, z); g.range = { low: w.low, high: w.high }; g.level = levelOf(g.scored, w); });
  var readable = list.filter(function (g) { return !g.blank && g.scored >= FLOOR; }), k = Math.max(0, readable.length - 1);
  var zc = k > 1 ? zFor(1 - (1 - conf / 100) / (2 * k)) : z, changes = [];
  for (var i = 1; i < readable.length; i++) {
    var a = readable[i - 1], b = readable[i], d = newcombe(b.very, b.scored, a.very, a.scored, zc);
    changes.push({ from: a.label, to: b.label, fromShare: a.share, toShare: b.share, diff: d.diff, low: d.low, high: d.high, verdict: d.low > 0 ? "up" : d.high < 0 ? "down" : "same" });
  }
  var change = changes.length ? changes[changes.length - 1] : null, text = "Over time, " + intro + ": ";
  if (change) {
    var a2 = readable[readable.length - 2], b2 = readable[readable.length - 1], v = change.verdict;
    text += "from " + a2.label + " (" + pct(a2.share) + ", " + people(a2.scored, "answer", "answers") + ") to " + b2.label + " (" + pct(b2.share) + ", " + people(b2.scored, "answer", "answers") + "), the share " +
      (v === "same" ? "moved " + pts(change.diff) + " points, but the " + conf + "% range of the change runs from " + pts(change.low) + " to " + pts(change.high) + " points: no clear change." :
        (v === "up" ? "rose " : "fell ") + pts(Math.abs(change.diff)) + " points (" + conf + "% range of the change " + pts(change.low) + " to " + pts(change.high) + " points): a change beyond noise.");
    if (k > 1) {
      var up = changes.filter(function (c) { return c.verdict === "up"; }).length, down = changes.filter(function (c) { return c.verdict === "down"; }).length;
      text += " Across the " + k + " changes, " + (up ? count(up) : "none") + " rose beyond noise and " + (down ? count(down) : "none") + " fell; with several changes, each range is widened (Bonferroni).";
    }
  } else text += readable.length === 1 ? "only " + readable[0].label + " has 40 answers, so there is nothing to compare it with yet." : "no wave has 40 answers yet, so none is read on its own.";
  var few = list.filter(function (g) { return !g.blank && g.scored < FLOOR; }).length;
  if (few && readable.length) text += " " + (few === 1 ? "1 wave has" : few + " waves have") + " fewer than 40 answers and " + (few === 1 ? "is" : "are") + " not compared.";
  return { column: W ? { index: W.column, header: W.header } : null, by: W ? W.by : null, dates: W ? W.dates : null, datesAssumed: W ? W.assumed : false, saved: saved,
    groups: list.map(function (g) { return { label: g.label, blank: g.blank, saved: !!g.saved, scored: g.scored, very: g.very, somewhat: g.somewhat, not: g.not, share: g.share, range: g.range, level: g.level, label2: LEVELS[g.level] }; }),
    change: change, changes: changes, tests: k, z: zc, text: text };
}
function readWaves(n, t, z, conf) {
  var W = n.waves, H = n.history, list = [], intro;
  if (H) list = H.waves.map(function (h) { return { label: h.label, blank: false, saved: true, very: h.very, somewhat: h.somewhat, not: h.not }; });
  var cur = W ? waveGroups(W, n.scoredRows) : [{ label: (H && H.current) || THIS_SURVEY, blank: false, very: t.very, somewhat: t.somewhat, not: t.not }];
  var taken = {};
  list.forEach(function (g) { taken[segKey(g.label)] = true; });
  cur.forEach(function (g) { if (!g.blank && taken[segKey(g.label)]) throw inputError('"' + shown(g.label, 40) + '" is both a saved survey in "history" and a wave of this survey.', "Leave it out of the history, or rename one of them."); });
  if (list.length + cur.length > MAX_WAVES) throw inputError("The history and this survey make " + (list.length + cur.length) + " waves; the engine compares up to 24.", "Leave out the oldest saved surveys.");
  var how = W ? (W.by === "answer" ? "by \"" + shown(W.header, 50) + "\"" : "by " + W.by + " of \"" + shown(W.header, 50) + "\"") : "";
  intro = H ? "across " + people(list.length, "saved survey", "saved surveys") + " and " + (W ? "this survey's waves " + how : "this survey") : how;
  return readTrend(list.concat(cur), z, conf, intro, W, H ? list.length : 0);
}

// What the next AAJ tools take from this reading: the segment to win first and the benefit to lead with.
function handoffOf(lead, reasons) {
  var seg = lead ? { column: lead.column.header, name: lead.group.name, scored: lead.group.scored, share: lead.group.share, range: lead.group.range, level: lead.group.level,
    clearlyAbove: !!(lead.group.vsRest && lead.group.vsRest.verdict === "above"), restShare: lead.group.vsRest ? lead.group.vsRest.restShare : null } : null;
  var ben = reasons && reasons.main ? { name: reasons.main.name, count: reasons.main.count, answered: reasons.main.answered, share: reasons.main.share, range: reasons.main.range, quotes: reasons.main.quotes } : null;
  var hold = reasons && reasons.holdBack && reasons.holdBack.top ? { name: reasons.holdBack.top.name, count: reasons.holdBack.top.count, answered: reasons.holdBack.answered } : null;
  return seg || ben ? { segment: seg, benefit: ben, holdBack: hold } : null;
}
function nextOf(lead, reasons, level) {
  var out = [];
  if (lead) out.push("Score " + q(lead.group.name) + " against other segments in beachhead-segment-selection (the Beachhead Segment Scorer), with this reading as its proof.");
  if (reasons && reasons.main) out.push("Write the positioning for " + (lead ? q(lead.group.name) : "the very disappointed users") + " around " + q(reasons.main.name) + " in positioning-statement (the Positioning Statement Generator), in their own words.");
  if (reasons && reasons.holdBack && reasons.holdBack.top) out.push("Put half the roadmap on " + q(reasons.main.name) + " and half on " + q(reasons.holdBack.top.name) + ", as Superhuman did.");
  return out;
}

function run(cfg) {
  var n = normalise(cfg), t = n.tally, z = Z[n.confidence], scored = t.very + t.somewhat + t.not;
  if (!scored) throw inputError("No answers to score: nobody chose very, somewhat or not disappointed" + (t.none ? " (" + people(t.none, "person says", "people say") + " they no longer use it)" : "") + (t.notRecent ? ", once the people without recent use are left out" : "") + ".");
  var share = t.very / scored, w = wilson(t.very, scored, z);
  var level = levelOf(scored, w);
  var settle = level === "around" ? settleAt(share, z) : null;
  var range = pct(w.low) + " to " + pct(w.high), head = pct(share) + " would be very disappointed (" + n.confidence + "% range " + range + "), from " + people(scored, "answer", "answers") + ".";
  var text;
  if (level === "few") text = head + " Superhuman found about 40 answers give a directional reading, so collect " + people(FLOOR - scored, "more", "more") + " before reading this against the 40% line.";
  else if (level === "above") text = head + " The whole range sits at or above Sean Ellis's 40% line: this survey shows fit.";
  else if (level === "below") text = head + " The whole range sits below Sean Ellis's 40% line: this survey does not show fit.";
  else text = head + " The range crosses Sean Ellis's 40% line, so this survey cannot yet say whether there is fit.";
  var lines = [];
  lines.push("Very disappointed: " + count(t.very) + " of " + count(scored) + " (" + pct(share) + "), " + n.confidence + "% range " + range + ".");
  lines.push("Somewhat disappointed: " + count(t.somewhat) + " (" + pct(t.somewhat / scored) + "). Not disappointed: " + count(t.not) + " (" + pct(t.not / scored) + ").");
  var left = [];
  if (t.none) left.push(people(t.none, "person who no longer uses it", "people who no longer use it"));
  if (t.notRecent) left.push(people(t.notRecent, "person without recent use", "people without recent use"));
  if (t.blank) left.push(people(t.blank, "blank answer", "blank answers"));
  if (left.length) lines.push("Left out of the score: " + left.join(", ") + ".");
  if (level === "around") {
    if (settle === null) lines.push("The share sits on the line itself, so no number of answers would settle it.");
    else if (settle.answers === null) lines.push("At " + pct(share) + ", even 10,000,000 answers would leave the range across the line.");
    else lines.push("At " + pct(share) + ", the range would sit on one side of the line from about " + count(settle.answers) + " answers, " + count(settle.answers - scored) + " more than now, if the share holds.");
  }
  var findings = [];
  if (n.source === "rows" && !n.recentUse) findings.push({ level: "note", id: "no-recent-use", text: "Every row was scored. Superhuman surveyed only people who had used the product at least twice in the last two weeks; give \"recentUse\" to score only recent users." });
  if (n.source === "rows" && n.column.found !== "given") findings.push({ level: "note", id: "column-found", text: "The fit answers were read from \"" + shown(n.column.header, 60) + "\", found by its " + (n.column.found === "header" ? "header" : "answers") + "." });
  if (t.none && t.none >= scored) findings.push({ level: "warn", id: "most-no-longer-use", text: people(t.none, "person says", "people say") + " they no longer use the product, as many as or more than those scored. The score reads only the people who still use it." });
  if (share === 0) findings.push({ level: "warn", id: "nobody-very", text: "Nobody said they would be very disappointed." });
  var segments = n.segments && n.segments.length ? bySegment(n.segments, t, scored, z, n.confidence) : null;
  // The strongest segment of the first segment column, when one is read: its users' words are quoted first.
  var lead = null;
  if (segments && segments[0].strongest !== null) { var s0 = segments[0]; lead = s0.groups.filter(function (g) { return !g.blank && g.name === s0.strongest; })[0]; lead = { column: s0.column, group: lead, key: segKey(lead.name) }; }
  var reasons = n.reasons ? readReasons(n.reasons, n.scoredRows, z, n.confidence, lead ? function (x) { return segKey(x.r[lead.column.index]) === lead.key; } : null) : null;
  var waves = n.waves || n.history ? readWaves(n, t, z, n.confidence) : null;
  if (reasons) {
    if (reasons.benefit.answered && reasons.benefit.answered < FLOOR) findings.push({ level: "note", id: "reasons-few", text: "Only " + people(reasons.benefit.answered, "very disappointed user", "very disappointed users") + " answered \"" + shown(reasons.benefitColumn.header, 50) + "\". Read the themes as direction, not as settled shares." });
    if (reasons.benefit.answered && reasons.benefit.uncoded / reasons.benefit.answered > 0.3) findings.push({ level: "note", id: "reasons-uncoded", text: count(reasons.benefit.uncoded) + " of " + count(reasons.benefit.answered) + " benefit answers use no theme's words. Add words or a theme, and read the answers that are left." });
    if (reasons.holdBack && reasons.holdBack.answered && reasons.holdBack.answered < FLOOR) findings.push({ level: "note", id: "holdback-few", text: "What holds them back rests on " + people(reasons.holdBack.answered, "answer", "answers") + ". Read it as direction, and ask more of these users." });
    if (reasons.draft) findings.push({ level: "note", id: "reasons-draft", text: "The themes are a draft from an AI the founder ran, not the founder's own coding. Check them against the answers before relying on them." });
  }
  if (waves && waves.datesAssumed) findings.push({ level: "note", id: "dates-assumed", text: "Dates such as 3/4/2026 were read month first (March 4). If they are day first, give \"waves\": { \"dates\": \"dmy\" }." });
  if (segments) segments.forEach(function (s) {
    var few = s.groups.filter(function (g) { return !g.blank && g.scored < FLOOR; });
    if (few.length) findings.push({ level: "note", id: "segments-few", text: "In \"" + shown(s.column.header, 60) + "\", " + (few.length === 1 ? "1 segment has" : few.length + " segments have") + " fewer than 40 answers: " + names(few.slice(0, 4).map(function (g) { return q(g.name, 30) + " (" + g.scored + ")"; })) + (few.length > 4 ? " and " + (few.length - 4) + " more" : "") + ". Merge small segments, or collect more answers, to read them." });
    var readable = s.groups.filter(function (g) { return !g.blank && g.scored >= FLOOR; });
    if (readable.length && !s.compared) findings.push({ level: "note", id: "segments-no-rest", text: "In \"" + shown(s.column.header, 60) + "\", no segment can be set against the rest, because the rest has fewer than 40 answers." });
  });
  var notes = [
    "The 40% line is Sean Ellis's: fit is at least 40% of active users saying they would be very disappointed if they could no longer use the product (" + SOURCES.line + ").",
    "The floor of 40 answers follows Superhuman, which found about 40 respondents give a directionally correct result (" + SOURCES.floor + ").",
    "The range is a Wilson score interval at " + n.confidence + "%. AAJ's view: read the line against the range, not the share alone, and leave out people who no longer use the product."
  ];
  if (reasons) notes.push("An answer counts for every theme whose words it uses. " + SUPERHUMAN_SPLIT + " AAJ's rule: a theme is clearly the main benefit only when its range sits wholly above the next theme's.");
  // Newcombe's interval is cited where it is first used: change over time, else segments.
  var newcombe = "Newcombe's hybrid score interval (" + SOURCES.difference + ")";
  if (waves) notes.push("AAJ's rule for change over time: each wave with 40 answers is set against the wave before it, with " + newcombe + " on the difference, widened (Bonferroni) when there are several changes." + (waves.saved ? " Saved surveys are counts only; the engine cannot check how they were asked." : ""));
  if (segments) notes.push("AAJ's rule for segments: a segment is read on its own only from 40 answers, the same floor as the whole survey, and set against everyone else scored, with " + (waves ? "Newcombe's interval" : newcombe) + " on the difference. When a column has several segments set against the rest, each range is widened (Bonferroni), so no segment stands out by chance.");
  return {
    product: n.product, confidence: n.confidence, z: z, source: n.source,
    column: n.column || null, recentUse: n.recentUse || null,
    counts: { very: t.very, somewhat: t.somewhat, not: t.not, none: t.none, blank: t.blank, notRecent: t.notRecent, rows: t.rows, scored: scored },
    share: share, range: w, somewhatShare: t.somewhat / scored, notShare: t.not / scored,
    verdict: { level: level, label: LEVELS[level], text: text },
    segments: segments, reasons: reasons, waves: waves, handoff: handoffOf(lead, reasons), next: nextOf(lead, reasons, level),
    settle: settle, line: LINE, floor: FLOOR,
    lines: lines, findings: findings, notes: notes,
    rules: { LINE: LINE, FLOOR: FLOOR, Z: Z }
  };
}

// Example Co., a fictional company, with invented answers: 158 rows from two survey waves of its users, and the
// counts it kept from a survey in June 2026.
// Counts that must hold exactly are spread evenly through the rows, so every column reads as planned.
function spread(spec) {
  var total = spec.reduce(function (a, x) { return a + x[1]; }, 0), got = spec.map(function () { return 0; }), out = [];
  for (var i = 0; i < total; i++) {
    var best = 0, bv = -Infinity;
    spec.forEach(function (x, j) { var v = x[1] * (i + 1) / total - got[j]; if (v > bv + 1e-12) { bv = v; best = j; } });
    out.push(spec[best][0]); got[best]++;
  }
  return out;
}
var DEMO_THEMES = {
  benefit: [{ name: "Saves time", words: ["time", "hour*", "fast*", "quick*", "minutes"] },
    { name: "One place for the numbers", words: ["one place", "dashboard", "single view", "all in one"] },
    { name: "Easy to share", words: ["share", "shares", "sharing", "board", "team", "teams", "investor*"] }],
  improve: [{ name: "Mobile app", words: ["mobile", "phone", "app", "ios", "android"] },
    { name: "More integrations", words: ["integration*", "connect*", "sync*", "hubspot", "salesforce", "quickbooks"] },
    { name: "Price", words: ["price*", "pricing", "cheap*", "expensive", "cost*"] }]
};
function demo() {
  var columns = ["Submitted", "How would you feel if you could no longer use Example Co.?", "How often have you used Example Co. in the last two weeks?", "Which best describes your role?",
    "What is the main benefit you receive from Example Co.?", "How can we improve Example Co. for you?"];
  var V = "Very disappointed", S = "Somewhat disappointed", N = "Not disappointed", D = "Every day", W = "A few times a week", F = "Founder or CEO", M = "Marketing", O = "Other";
  var plan = [[V, D, F, 24], [V, W, F, 6], [V, D, M, 11], [V, W, M, 4], [V, D, O, 6], [V, W, O, 1],
    [S, D, F, 8], [S, W, F, 6], [S, D, M, 10], [S, W, M, 15], [S, D, O, 9], [S, W, O, 13],
    [N, D, F, 3], [N, W, F, 3], [N, D, M, 4], [N, W, M, 6], [N, D, O, 5], [N, W, O, 6],
    ["N/A, I no longer use Example Co.", "Not at all", M, 3], ["N/A, I no longer use Example Co.", "Not at all", O, 3], [S, "Once", F, 2], [S, "Once", M, 3], [S, "Once", O, 2],
    [N, "Not at all", O, 3], ["", D, F, 1], ["", D, M, 1]];
  // Per group of the scored answers: the wave (September or December 2026), the benefit named, and for the
  // somewhat disappointed, what would improve it. T saves time, P one place, H easy to share, U none of these.
  var seq = {
    waveV: spread([["09", 15], ["12", 37]]), waveS: spread([["09", 30], ["12", 31]]), waveN: spread([["09", 15], ["12", 12]]),
    benV: spread([["T", 30], ["P", 12], ["H", 6], ["U", 4]]), benS: spread([["T", 22], ["P", 15], ["H", 10], ["U", 14]]), benN: spread([["T", 3], ["P", 4], ["H", 2], ["U", 18]]),
    impST: spread([["M", 9], ["I", 7], ["C", 3], ["U", 3]]), impSO: spread([["M", 8], ["I", 10], ["C", 6], ["U", 15]]), impV: spread([["I", 10], ["M", 6], ["U", 36]]), impN: spread([["C", 10], ["U", 17]])
  };
  var said = {
    T: ["It saves me hours every week", "Faster month-end reporting", "Quick answers without building a spreadsheet", "Saves time on reporting", "I get the numbers in minutes"],
    P: ["All my metrics in one place", "One dashboard for the whole business", "A single view of revenue and spend", "Everything in one place"],
    H: ["Easy to share with my board", "My team sees the same numbers", "Sharing updates with investors"],
    U: ["Not sure yet", "It works", "Good product", "Hard to say"],
    M: ["A mobile app, please", "Let me check it on my phone", "Better phone experience"],
    I: ["Connect to HubSpot", "Sync with our accounting tool", "More integrations"],
    C: ["Lower the price", "A cheaper plan for small teams", "Too expensive for us"],
    X: ["Nothing comes to mind", "Keep going", "More templates"]
  };
  var at = {}, next = function (k) { at[k] = (at[k] || 0) + 1; return at[k] - 1; }, text = function (k) { var list = said[k]; return list[next("t" + k) % list.length]; };
  var rows = [];
  plan.forEach(function (p) {
    for (var i = 0; i < p[3]; i++) {
      var kept = p[1] === D || p[1] === W, g = !kept ? "" : p[0] === V ? "V" : p[0] === S ? "S" : p[0] === N ? "N" : "";
      var wave = g ? seq["wave" + g][next("w" + g)] : "12", ben = g ? seq["ben" + g][next("b" + g)] : "U";
      var imp = g === "S" ? seq[ben === "T" ? "impST" : "impSO"][next(ben === "T" ? "iST" : "iSO")] : g ? seq["imp" + g][next("i" + g)] : "U";
      var dayN = next("d" + wave), day = wave === "09" ? 1 + (dayN % 28) : 1 + (dayN % 14);
      rows.push(["2026-" + wave + "-" + (day < 10 ? "0" : "") + day, p[0], p[1], p[2], text(ben), text(imp === "U" ? "X" : imp)]);
    }
  });
  return { product: "Example Co.", columns: columns, rows: rows, recentUse: { column: 2, keep: ["Every day", "A few times a week"] }, segments: ["Which best describes your role?"],
    reasons: { benefitColumn: 4, benefitThemes: DEMO_THEMES.benefit, improveColumn: 5, improveThemes: DEMO_THEMES.improve },
    waves: { column: "Submitted", by: "month" }, history: { waves: [{ label: "June 2026", very: 9, somewhat: 27, not: 14 }] } };
}
var DEMO = demo();
/* aaj:core:end */

/* ─────────────────────────── output ─────────────────────────── */

function lines(text, indent) {
  var words = String(text).split(/\s+/), out = [], cur = "";
  words.forEach(function (w) { if (cur && (cur + " " + w).length > 92) { out.push(cur); cur = w; } else cur = cur ? cur + " " + w : w; });
  if (cur) out.push(cur);
  return out.map(function (l) { return indent + l; });
}
function pad(s, n) { s = String(s); return s.length >= n ? s : s + new Array(n - s.length + 1).join(" "); }
function padL(s, n) { s = String(s); return s.length >= n ? s : new Array(n - s.length + 1).join(" ") + s; }
function wrap(text, indent) { return lines(text, indent + "  ").map(function (l, i) { return i === 0 ? indent + "- " + l.slice(indent.length + 2) : l; }); }

function render(r) {
  var out = [];
  out.push("AAJ product-market fit score");
  out.push("------------------------------------------------------------------");
  if (r.product) out.push("  " + r.product);
  out = out.concat(lines(r.verdict.label + ": " + r.verdict.text, "  "));
  out.push("");
  out.push("The reading");
  r.lines.forEach(function (l) { out = out.concat(wrap(l, "  ")); });
  if (r.source === "rows") {
    out = out.concat(wrap("Fit column: \"" + r.column.header + "\"." + (r.recentUse ? " Recent use: \"" + r.recentUse.header + "\" is one of " + r.recentUse.keep.map(function (k) { return "\"" + k + "\""; }).join(", ") + "." : ""), "  "));
  }
  if (r.segments) r.segments.forEach(function (s) {
    out.push("");
    out.push("By segment: " + shown(s.column.header, 60));
    out.push("  " + pad("Segment", 24) + padL("Answers", 8) + padL("Very", 8) + "   " + pad(r.confidence + "% range", 17) + "Against the rest");
    s.groups.forEach(function (g) {
      var vs = g.blank ? "Not read" : g.vsRest ? { above: "Clearly above", below: "Clearly below", same: "Not clearly different" }[g.vsRest.verdict] + " (" + pct(g.vsRest.restShare) + ")" : g.scored < FLOOR ? "Too few to read" : "Rest too small to compare";
      out.push("  " + pad(shown(g.name, 23), 24) + padL(count(g.scored), 8) + padL(pct(g.share), 8) + "   " + pad(pct(g.range.low) + " to " + pct(g.range.high), 17) + vs);
    });
    out = out.concat(lines(s.text, "  "));
  });
  if (r.reasons) {
    var R = r.reasons, H = R.holdBack, row = function (name, n, share, range) { return ("  " + pad(shown(name, 27), 28) + padL(n, 8) + padL(share, 8) + "   " + range).replace(/\s+$/, ""); };
    out.push("");
    out.push("Why they would miss it" + (R.draft ? " (themes drafted with AI)" : ""));
    out = out.concat(lines("Main benefit, from the " + people(R.benefit.answered, "very disappointed user", "very disappointed users") + " who answered \"" + shown(R.benefitColumn.header, 60) + "\"", "  "));
    if (R.benefit.answered) {
      out.push("  " + pad("Theme", 28) + padL("Named", 8) + padL("Share", 8) + "   " + r.confidence + "% range");
      R.benefit.themes.forEach(function (t) { out.push(row(t.name, count(t.count), pct(t.share), pct(t.range.low) + " to " + pct(t.range.high))); });
      if (R.benefit.uncoded) out.push(row("No theme's words", count(R.benefit.uncoded), pct(R.benefit.uncoded / R.benefit.answered), ""));
    }
    if (H && H.themes && H.answered) {
      out = out.concat(lines("What holds back the " + people(H.sharers, "somewhat disappointed user", "somewhat disappointed users") + " who also name " + q(H.name) + ", from \"" + shown(R.improveColumn.header, 60) + "\"", "  "));
      out.push("  " + pad("Theme", 28) + padL("Named", 8) + padL("Share", 8) + "   " + r.confidence + "% range");
      H.themes.forEach(function (t) { out.push(row(t.name, count(t.count), pct(t.share), pct(t.range.low) + " to " + pct(t.range.high))); });
      if (H.uncoded) out.push(row("No theme's words", count(H.uncoded), pct(H.uncoded / H.answered), ""));
    }
    out = out.concat(lines(R.text, "  "));
    if (R.main && R.main.quotes.length) out = out.concat(lines("In their words: " + R.main.quotes.slice(0, 2).map(function (x) { return "\"" + x + "\""; }).join("; ") + ".", "  "));
    if (H && H.top && H.top.quotes.length) out = out.concat(lines("What holds them back, in their words: " + H.top.quotes.slice(0, 2).map(function (x) { return "\"" + x + "\""; }).join("; ") + ".", "  "));
    if (H && !H.themes && H.quotes.length) out = out.concat(lines("Their answers: " + H.quotes.map(function (x) { return "\"" + x + "\""; }).join("; ") + ".", "  "));
  }
  if (r.waves) {
    var Wv = r.waves;
    out.push("");
    out.push("Over time" + (Wv.column ? ": " + (Wv.by === "answer" ? "by " : "by " + Wv.by + " of ") + "\"" + shown(Wv.column.header, 50) + "\"" : "") + (Wv.saved ? (Wv.column ? ", with " : ": ") + people(Wv.saved, "saved survey", "saved surveys") + (Wv.column ? "" : " and this survey") : ""));
    out.push("  " + pad("Wave", 25) + padL("Answers", 8) + padL("Very", 8) + "   " + pad(r.confidence + "% range", 17) + "Reading");
    Wv.groups.forEach(function (g) { out.push("  " + pad(shown(g.label + (g.saved ? " (saved)" : ""), 24), 25) + padL(count(g.scored), 8) + padL(pct(g.share), 8) + "   " + pad(pct(g.range.low) + " to " + pct(g.range.high), 17) + (g.blank ? "Not read" : g.scored < FLOOR ? "Too few to read" : LEVELS[g.level])); });
    out = out.concat(lines(Wv.text, "  "));
  }
  if (r.next && r.next.length) {
    out.push("");
    out.push("Next");
    r.next.forEach(function (x) { out = out.concat(wrap(x, "  ")); });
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

module.exports = { run, render, normalise, demo, kindOf, norm, wilson, rangeAt, settleAt, zFor, newcombe, segKey, textKey, themePattern, dateParts, pct, DEMO, DEMO_THEMES, LEVELS, VS_REST, KINDS, KIND_LABEL, SOURCES, Z,
  MAX_THEMES, MAX_WORDS, MAX_WAVES,
  FIELDS, COUNT_FIELDS, USE_FIELDS, LINE, FLOOR, MAX_ROWS, MAX_COLUMNS, MAX_CELL, MAX_COUNT, LABEL_MAX, SETTLE_MAX, MAX_SEGMENT_COLUMNS, MAX_SEGMENT_VALUES, NO_ANSWER };
