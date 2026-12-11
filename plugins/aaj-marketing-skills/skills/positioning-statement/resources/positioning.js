#!/usr/bin/env node
/*
 * AAJ Positioning Statement - positioning system and linter
 * Part of the "positioning-statement" Agent Skill.
 *
 * Turns the seven positioning choices (plus optional proof) into the same five
 * assets as the AAJ Positioning Statement Generator
 * (aajconsult.com/tools/positioning-statement-generator): the classic
 * statement, a one-line value proposition, a 30-second pitch for one of three
 * audiences, a homepage hero suggestion and a positioning canvas. It runs the
 * page's linter on the same inputs: buzzwords, a target customer that is
 * everyone, a differentiator that is a claim with no number behind it, a
 * benefit phrased as a feature, and a differentiator identical to the
 * alternative. The output matches the page's copied and downloaded text.
 *
 * USAGE
 *   node positioning.js                       # demo
 *   node positioning.js '<json-config>'       # your own
 *   node positioning.js '<json-config>' --json
 *   node positioning.js --help
 *
 * CONFIG (JSON) - every field is optional; an empty slot shows as [placeholder]
 *
 *   {
 *     "product":  "product or company name",
 *     "customer": "target customer - a segment you could name 20 real examples of",
 *     "need":     "their problem, starting with who...",
 *     "category": "the market category buyers already shop in",
 *     "benefit":  "the key benefit, as an outcome (a verb, not a feature)",
 *     "alt":      "the real alternative - what they would do without you",
 *     "diff":     "the key differentiator - a capability, not a claim",
 *     "proof":    "a number, named customer or result (optional)",
 *     "aud":      "customer" | "investor" | "internal"     // pitch audience, default customer
 *   }
 *
 * RULES (the same ones the page applies)
 *   - Buzzwords are flagged in the category, benefit, differentiator, problem
 *     and customer: innovative, best-in-class, world-class, cutting-edge,
 *     revolutionary, disruptive, next-generation, state-of-the-art, seamless,
 *     leading, synergy, game-changing, holistic, robust, turnkey, solutions,
 *     leverage, empower.
 *   - A differentiator using better, faster, cheaper, easier, smarter,
 *     superior or "the best" is flagged as a claim unless it carries a measured
 *     number: a percent, a multiple ("3x", "10 times"), an amount of money or a
 *     time ("2 days"). A bare digit ("v2", "24/7", "in 2026") is not one. When
 *     it does carry a measured number and the proof field is empty, the proof
 *     field is flagged: the number needs a source, a named customer or a result.
 *   - Grammar: "a" or "an" goes by how the category's first word is said
 *     (acronyms letter by letter: "an AI copilot", "a CRM"), and "who" is added
 *     before a problem that does not start with who/whose/that/which. The
 *     benefit and differentiator are verb phrases that follow the product's name
 *     ("cuts the monthly close"); the value proposition reads
 *     "For <customer>, <product> <benefit>, because it <differentiator>."
 *   - The page lists at most six lint messages and shows none until one of the
 *     seven core fields has text; the engine returns all of them as well.
 *
 * The linter checks wording, not truth: a clean lint does not mean the
 * positioning is right. Pressure-test it with the checklist in
 * positioning-template.md and with customers.
 */

// --- AAJ arg normalisation ---------------------------------------------------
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

/* aaj:core:begin */
var FIELDS = ["product", "customer", "need", "category", "benefit", "alt", "diff", "proof"];
var CORE = ["product", "customer", "need", "category", "benefit", "alt", "diff"];
var AUDIENCES = ["customer", "investor", "internal"];
// Single-line fields on the page; a browser strips line breaks from these, so the engine does too.
var SINGLE_LINE = ["product", "customer", "category", "alt", "proof"];
var SHARE_BASE_URL = "https://aajconsult.com/tools/positioning-statement-generator";

var BUZZ = ["innovative","best-in-class","best in class","world-class","cutting-edge","cutting edge","revolutionary","disruptive","next-generation","next generation","state-of-the-art","state of the art","seamless","leading","synergy","game-changing","game changing","holistic","robust","turnkey","solutions","leverage","empower"];
var CLAIMS = ["better", "faster", "cheaper", "easier", "smarter", "superior", "the best"];
// A measured number in a (lower-cased) differentiator: a percent, a multiple, an amount of
// money or a time. A bare digit ("v2", "24/7", "in 2026") is not one. No lookbehind (old Safari).
var MEASURED = /\d[\d,.]*\s?(?:%|percent\b|x\b|\u00d7|times\b)|[$\u20ac\u00a3\u20b9]\s?\d|\d[\d,.]*\s?(?:ms|milliseconds?|seconds?|secs?|minutes?|mins?|hours?|hrs?|days?|weeks?|months?|years?)\b/;
var BROAD = ["everyone", "anybody", "anyone", "all businesses", "businesses", "companies", "people", "users"];
var LINT_SHOWN = 6;  // the page lists at most this many lint messages at once
var LINT_OK = "No vague language detected: every slot is doing real work.";

function inputError(msg, hint) {
  var e = new Error(msg);
  e.hint = hint;
  e.isInputError = true;
  return e;
}

// Lower-cases the first letter of a slot so it reads mid-sentence, unless the first
// word has a capital after its first letter: an acronym or a name ("AI", "SaaS", "HubSpot").
function lcFirst(s) {
  if (!s) return s;
  if (/^[^\s]+/.test(s) && /[A-Z]/.test(s.match(/^[^\s]+/)[0].slice(1))) return s;
  return s.charAt(0).toLowerCase() + s.slice(1);
}
function ucFirst(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; }
function clean(s) { return s.replace(/[.\s]+$/, ""); }
function stripWho(s) { return clean(s).replace(/^who\s+/i, ""); }
function noArt(s) { return s.replace(/^(a|an|the)\s+/i, ""); }
// "a" or "an" for the word that follows, by how it is said: "an AI copilot", "a SaaS
// tool", "an hourly plan", "a unified ledger". Acronyms are read letter by letter.
function article(s) {
  var w = (String(s).replace(/^[^A-Za-z0-9]+/, "").match(/^[A-Za-z0-9]+/) || [""])[0];
  if (!w) return "a";
  if (/^[A-Z]+$/.test(w) || w.length === 1) return /^[AEFHILMNORSX]/i.test(w) ? "an" : "a";
  var l = w.toLowerCase();
  if (/^[0-9]/.test(l)) return /^8/.test(l) || /^1[18]$/.test(l) ? "an" : "a";
  if (/^(uni|use|usu|uti|ura|uro|eu|ewe|one|once)/.test(l)) return "a";
  if (/^(hour|honest|honou?r|heir)/.test(l)) return "an";
  return /^[aeiou]/.test(l) ? "an" : "a";
}
// The problem clause reads after the customer: "For founders who lose hours...".
function whoClause(s) { return /^(who|whose|that|which)\b/i.test(s) ? s : "who " + s; }

function normalise(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw inputError("Input must be a JSON object.");
  var unknown = Object.keys(input).filter(function (k) { return FIELDS.indexOf(k) < 0 && k !== "aud"; });
  if (unknown.length) throw inputError("Unknown field" + (unknown.length > 1 ? "s" : "") + ": " + unknown.join(", ") + ".", "Fields are: " + FIELDS.join(", ") + ", aud.");
  var n = {};
  FIELDS.forEach(function (k) {
    var v = String(input[k] == null ? "" : input[k]);
    if (SINGLE_LINE.indexOf(k) >= 0) v = v.replace(/[\r\n]/g, "");
    n[k] = v.trim();
  });
  n.aud = input.aud == null || input.aud === "" ? "customer" : String(input.aud);
  if (AUDIENCES.indexOf(n.aud) < 0) throw inputError("\"aud\" must be one of: " + AUDIENCES.join(", ") + ".");
  return n;
}

function generate(input) {
  var n = normalise(input);
  var val = function (k) { return n[k]; };
  var txt = function (k, fallback) { var v = val(k); return v ? clean(v) : "[" + fallback + "]"; };
  // The name keeps a closing full stop ("Example Co."); it never ends a sentence.
  var name = function () { return val("product") || "[Product]"; };
  var aCat = function (cat) { return article(cat) + " " + cat; };

  // ---- the linter
  var issues = [], flagged = [];
  var flag = function (k, msg) { if (flagged.indexOf(k) < 0) flagged.push(k); issues.push(msg); };
  BUZZ.forEach(function (w) {
    var rx = new RegExp("\\b" + w.replace(/[-\s]/g, "[-\\s]") + "\\b", "i");
    ["category", "benefit", "diff", "need", "customer"].forEach(function (k) {
      if (rx.test(val(k)))
        flag(k, "\"" + w + "\" in " + (k === "diff" ? "your differentiator" : "your " + k) + " is a buzzword: replace it with the specific thing you do.");
    });
  });
  var c = val("customer").toLowerCase();
  if (c && BROAD.some(function (w) { return c === w || c === "all " + w; }))
    flag("customer", "Target customer is too broad: narrow until you could name 20 real examples.");
  var d = val("diff").toLowerCase();
  if (d && CLAIMS.some(function (w) { return new RegExp("\\b" + w + "\\b").test(d); })) {
    if (!MEASURED.test(d))
      flag("diff", "Differentiator reads as a claim (\"better/faster\") without a capability or a measured number behind it (a percent, a multiple, an amount or a time).");
    else if (!val("proof"))
      flag("proof", "Your differentiator claims a number. Add the proof behind it: a source, a named customer or a result.");
  }
  var b = val("benefit").toLowerCase();
  if (b && /^(has|with|features|offers|includes|provides)\b/.test(b))
    flag("benefit", "That reads like a feature (what it has). Restate as the outcome the customer gets.");
  if (val("diff") && val("alt") && clean(val("diff")).toLowerCase() === clean(val("alt")).toLowerCase())
    flag("diff", "Differentiator and alternative are identical: the \"unlike\" clause needs a contrast.");
  if (val("need") && !/^who\b/i.test(val("need")))
    issues.push("Tip: phrase the problem starting with \"who…\" so the statement reads naturally.");
  var anyCore = CORE.some(function (k) { return val(k); });
  var lint = {
    shown: anyCore,
    issues: issues,
    flagged: flagged,
    display: !anyCore ? [] : (issues.length ? issues.slice(0, LINT_SHOWN) : [LINT_OK])
  };

  // ---- the five assets
  // The benefit and differentiator are verb phrases that follow the product's name
  // ("cuts the monthly close"), so each template puts them straight after a subject.
  var statement =
    "For " + txt("customer", "target customer") + " " +
    (val("need") ? whoClause(lcFirst(clean(val("need")))) : "[who have this problem]") + ", " +
    name() + " is " + aCat(lcFirst(txt("category", "market category"))) +
    " that " + lcFirst(txt("benefit", "key benefit")) + ". Unlike " +
    lcFirst(txt("alt", "the alternative")) + ", " + name() + " " +
    lcFirst(txt("diff", "key differentiator")) + ".";

  var valueProp =
    "For " + lcFirst(txt("customer", "your customer")) + ", " + name() + " " +
    (val("benefit") ? lcFirst(clean(val("benefit"))) : "[delivers the key benefit]") +
    (val("diff") ? ", because it " + lcFirst(clean(val("diff"))) : "") + ".";

  var p = name();
  var cu = lcFirst(txt("customer", "our customer"));
  var ne = val("need") ? stripWho(val("need")) : "";
  var ca = lcFirst(txt("category", "category"));
  var be = val("benefit") ? lcFirst(clean(val("benefit"))) : "[benefit]";
  var al = lcFirst(txt("alt", "the status quo"));
  var di = val("diff") ? lcFirst(clean(val("diff"))) : "[differentiator]";
  var pr = val("proof") ? " " + ucFirst(clean(val("proof"))) + "." : "";
  var pitch;
  if (n.aud === "investor") {
    pitch = p + " is " + aCat(ca) + " for " + cu + (ne ? ", who today " + lcFirst(ne) : "") +
      ". Their current answer is " + al + ", and it fails them. We win because " + p + " " + di +
      ". For customers, that means it " + be + "." + pr;
  } else if (n.aud === "internal") {
    pitch = "We win when " + cu + (ne ? " who " + lcFirst(ne) : "") + " choose " + p + " over " + al +
      ". They choose us because " + p + " " + di + ". Every feature, page, and campaign should reinforce one promise: " + p + " " + be + "." + pr;
  } else {
    pitch = "If you’re one of the " + noArt(cu) + (ne ? " " + whoClause(lcFirst(clean(val("need")))) : "") +
      ", you’ve probably been making do with " + al + ". " + p + " is " + aCat(ca) +
      " built for exactly this: it " + di + ". The result: it " + be + "." + pr;
  }

  var heroHeadline = val("benefit") ? ucFirst(clean(val("benefit"))) : "[Your key benefit, stated as a headline]";
  var heroSub = "The " + lcFirst(txt("category", "category")) + " for " + lcFirst(txt("customer", "your customer")) + ". " +
    (val("diff") ? ucFirst(clean(val("diff"))) + ". " : "") +
    (val("alt") ? "No more " + noArt(lcFirst(clean(val("alt")))) + "." : "");

  var canvas = [
    ["Target customer", "customer"], ["Problem", "need"], ["Category", "category"],
    ["Key benefit", "benefit"], ["Real alternative", "alt"], ["Differentiator", "diff"], ["Proof", "proof"]
  ].map(function (r) { return r[0] + ": " + (val(r[1]) ? clean(val(r[1])) : "not given"); }).join("\n");

  var q = new URLSearchParams();
  FIELDS.forEach(function (k) { if (val(k)) q.set(k, val(k)); });
  q.set("aud", n.aud);
  var shareLink = SHARE_BASE_URL + "?" + q.toString();

  var doc = "# " + (val("product") || "Positioning") + ": Positioning System\n\n" +
    "## Positioning statement\n" + statement + "\n\n" +
    "## One-line value proposition\n" + valueProp + "\n\n" +
    "## Elevator pitch (" + n.aud + ")\n" + pitch + "\n\n" +
    "## Homepage hero\n**" + heroHeadline + "**\n" + heroSub + "\n\n" +
    "## Positioning canvas\n" + canvas + "\n\n" +
    "---\nGenerated with AAJ’s free Positioning Statement Generator: " + shareLink + "\n";

  var filled = CORE.filter(function (k) { return val(k); }).length;
  return {
    aud: n.aud,
    completeness: { filled: filled, of: CORE.length, label: filled + " of 7 core fields" },
    statement: statement, valueProp: valueProp, pitch: pitch,
    hero: { headline: heroHeadline, sub: heroSub },
    canvas: canvas, lint: lint, shareLink: shareLink, doc: doc,
    fileName: ((val("product") || "positioning").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "positioning") + "-positioning.md"
  };
}
/* aaj:core:end */

/* ─────────────────────────── cli ─────────────────────────── */

function render(r) {
  const L = [];
  L.push(`Positioning system - ${r.completeness.label}`);
  L.push('');
  L.push('Linter');
  if (!r.lint.shown) L.push('  (nothing to check until one of the seven core fields has text)');
  else if (!r.lint.issues.length) L.push(`  ok  ${LINT_OK}`);
  else r.lint.issues.forEach((m) => L.push(`  !   ${m}`));
  if (r.lint.issues.length > LINT_SHOWN) L.push(`  (the page shows the first ${LINT_SHOWN} of these ${r.lint.issues.length})`);
  if (r.lint.flagged.length) L.push(`  Fields flagged: ${r.lint.flagged.join(', ')}`);
  L.push('');
  L.push(r.doc.trimEnd());
  return L.join('\n');
}

// Example inputs only: a fictional product, written badly on purpose so the linter has work to do.
const DEMO = {
  product: 'Shiftboard',
  customer: 'companies',
  need: 'struggle to fill last-minute shifts',
  category: 'innovative scheduling solutions',
  benefit: 'offers a mobile app for shift swaps',
  alt: 'a group chat and a spreadsheet',
  diff: 'is faster than other tools',
  proof: '',
  aud: 'investor',
};

function main() {
  const argv = process.argv.slice(2);
  const jsonOut = argv.includes('--json');
  const rest = argv.filter((a) => a !== '--json');
  const arg = rest[0] === '--demo' ? undefined : rest[0];
  if (arg === '--help' || arg === '-h') {
    console.log(require('fs').readFileSync(__filename, 'utf8').split('*/')[0].replace(/^#!.*\n/, '').replace(/^\/\*/, ''));
    process.exit(0);
  }
  let cfg;
  if (arg) {
    try { cfg = JSON.parse(arg); }
    catch (e) { console.error('error: Invalid JSON. Run --help for the schema.\n       ' + e.message); process.exit(1); }
    strictShapes(cfg, shapeRules());
  } else {
    cfg = DEMO;
    if (!jsonOut) console.log('(no config - demo with fictional example inputs: a customer that is everyone, buzzwords in the category, a feature for a benefit and a claim for a differentiator)\n');
  }
  try {
    const r = generate(cfg);
    console.log(jsonOut ? JSON.stringify(r, null, 2) : render(r));
  } catch (e) {
    if (!e.isInputError) throw e;
    console.error('error: ' + e.message);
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
    ['alt', 'text'],
    ['benefit', 'text'],
    ['category', 'text'],
    ['customer', 'text'],
    ['diff', 'text'],
    ['need', 'text'],
    ['product', 'text'],
    ['proof', 'text']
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

module.exports = { generate, normalise, article, FIELDS, CORE, AUDIENCES, BUZZ, CLAIMS, BROAD, LINT_SHOWN, LINT_OK };
