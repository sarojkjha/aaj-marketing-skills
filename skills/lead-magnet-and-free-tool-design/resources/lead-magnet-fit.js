#!/usr/bin/env node
/*
 * AAJ Lead Magnet & Free Tool Design: engine
 * Part of the "lead-magnet-and-free-tool-design" Agent Skill.
 *
 * AAJ's position: ungate ideas, gate tools. A lead magnet earns an email
 * when it does a job for the buyer in minutes, only appeals to the buyer
 * you want, and leads somewhere. The engine scores candidate ideas on
 * those rules against the effort to build them, and reads a live magnet on
 * the qualified leads it produces rather than the downloads it counts.
 * The scoring rules are AAJ's own; no outside benchmark is used.
 *
 * Usage
 *   node lead-magnet-fit.js                    # demo
 *   node lead-magnet-fit.js '<json-config>'    # your own
 *   node lead-magnet-fit.js --help
 *
 * Config (JSON): "ideas", "results": either or both
 *
 *   {
 *     "ideas": [
 *       { "name": "Churn & NRR calculator", "kind": "tool",      // tool | template | assessment | checklist | guide | report | course
 *         "problem": "Founders cannot tell whether their retention is good",   // the buyer problem it solves, in one sentence
 *         "minutesToValue": 5,                // minutes from arrival to a useful answer
 *         "reusable": true,                   // would the same person come back to it
 *         "icpOnly": true,                    // does it appeal only to the buyer you want
 *         "qualifyingInputs": true,           // do its inputs reveal fit (stage, size, spend)
 *         "nextStep": "Retention audit call",  // where it leads
 *         "gated": false,                     // email required before use
 *         "buildHours": 30 }
 *     ],
 *     "results": {
 *       "targetCostPerQualified": 60,         // optional
 *       "magnets": [
 *         { "name": "Churn & NRR calculator", "visitors": 1400, "starts": 610, "completions": 480,
 *           "emails": 130, "qualified": 61, "meetings": 7, "cost": 2400 }
 *       ]
 *     }
 *   }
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

/* aaj:core:begin: copied verbatim into any AAJ tool that runs this engine */
var IDEA_KINDS = ['tool', 'template', 'assessment', 'checklist', 'guide', 'report', 'course'];
var GATEABLE = ['tool', 'template', 'assessment', 'course'];   // "ungate ideas, gate tools": these do a job and may fairly ask for an email
var QUICK_MINUTES = 10;         // a useful answer within this many minutes scores full marks for time-to-value (engine rule)
var SLOW_MINUTES = 30;          // ... within this many, half marks (engine rule)
var BIG_BUILD_HOURS = 80;       // above this, ship a smaller version first (engine rule)
var MIN_EMAILS = 20;            // below this many emails a magnet is too early to judge (engine rule)
var QUALIFIED_KEEP = 0.4;       // qualified share of emails at or above this: keep (engine rule)
var QUALIFIED_RETIRE = 0.2;     // ... below this: retire or re-aim (engine rule)
var COMPLETION_MIN = 0.5;       // completions / starts below this: the flow is the problem (engine rule)
var START_MIN = 0.1;            // starts / visitors below this: the page is the problem (engine rule)
var MAX_SCORE = 10;

function inputError(msg) { var e = new Error(msg); e.isInputError = true; return e; }
function isNum(v) { return typeof v === 'number' && isFinite(v); }

function scoreIdeas(list) {
  if (!Array.isArray(list) || !list.length) throw inputError('"ideas" needs at least one idea.');
  var rows = list.map(function (x, i) {
    var name = String(x.name || ('Idea ' + (i + 1)));
    var kind = String(x.kind || '').toLowerCase().trim();
    var findings = [];
    var add = function (level, id, text) { findings.push({ level: level, id: id, text: text }); };
    var parts = [];
    var score = 0;
    if (IDEA_KINDS.indexOf(kind) === -1) add('improve', 'kind', 'Kind "' + kind + '" is not one of ' + IDEA_KINDS.join(', ') + '.');
    var problem = String(x.problem || '').trim();
    if (problem) { score += 2; parts.push('specific problem +2'); } else add('fix', 'no-problem', 'No buyer problem stated. A magnet that is "about" a topic collects readers, not buyers.');
    if (x.icpOnly === true) { score += 2; parts.push('appeals only to your buyer +2'); } else add('improve', 'broad', 'It appeals beyond the buyer you want, so the list it builds will need qualifying and most of it will never buy.');
    var mins = isNum(x.minutesToValue) ? x.minutesToValue : null;
    if (mins !== null && mins <= QUICK_MINUTES) { score += 2; parts.push('answer in <=' + QUICK_MINUTES + ' min +2'); }
    else if (mins !== null && mins <= SLOW_MINUTES) { score += 1; parts.push('answer in <=' + SLOW_MINUTES + ' min +1'); }
    else if (mins === null) add('improve', 'no-time', 'Say how many minutes it takes to get a useful answer.');
    else add('improve', 'slow', mins + ' minutes to a useful answer. Above ' + SLOW_MINUTES + ' most people stop before they get it.');
    if (x.reusable === true) { score += 2; parts.push('reusable +2'); } else add('info', 'one-off', 'A one-off: once read, never returned to. Fine, but it earns no second visit.');
    if (x.qualifyingInputs === true) { score += 1; parts.push('inputs reveal fit +1'); }
    var next = String(x.nextStep || '').trim();
    if (next) { score += 1; parts.push('leads somewhere +1'); } else add('improve', 'no-next-step', 'No next step. Say what the person is offered once they have their answer.');
    if (x.gated === true && GATEABLE.indexOf(kind) === -1) add('fix', 'gated-ideas', 'A ' + kind + ' is ideas, and ideas should travel. Gate tools and templates; publish the thinking so it can be forwarded.');
    if (x.gated === false && GATEABLE.indexOf(kind) !== -1 && !next) add('info', 'ungated-tool', 'An ungated ' + kind + ' with no next step gives value and asks nothing. Add the next step, or ask for the email at the result.');
    var hours = isNum(x.buildHours) && x.buildHours > 0 ? x.buildHours : null;
    if (hours === null) add('improve', 'no-effort', 'No build estimate, so it cannot be ranked against the others.');
    else if (hours > BIG_BUILD_HOURS) add('info', 'big-build', hours + ' hours to build. Above ' + BIG_BUILD_HOURS + ' (this engine\'s rule) ship a smaller version first and see whether anyone uses it.');
    var perTenHours = hours ? score / (hours / 10) : null;
    var status = findings.some(function (f) { return f.level === 'fix'; }) ? 'fix' : hours === null ? 'unranked' : 'ranked';
    return { name: name, kind: kind, score: score, maxScore: MAX_SCORE, scoreParts: parts, buildHours: hours, scorePerTenHours: perTenHours, gated: x.gated === true, status: status, findings: findings };
  });
  rows.sort(function (a, b) {
    var ra = a.scorePerTenHours == null ? -1 : a.scorePerTenHours, rb = b.scorePerTenHours == null ? -1 : b.scorePerTenHours;
    return rb - ra || b.score - a.score;
  });
  var first = rows.filter(function (r) { return r.status === 'ranked'; })[0] || null;
  return { ideas: rows, buildFirst: first ? first.name : null };
}

function readResults(res) {
  res = res || {};
  var list = Array.isArray(res.magnets) ? res.magnets : [];
  if (!list.length) throw inputError('"results.magnets" needs at least one magnet.');
  var target = isNum(res.targetCostPerQualified) && res.targetCostPerQualified > 0 ? res.targetCostPerQualified : null;
  var rows = list.map(function (m, i) {
    var name = String(m.name || ('Magnet ' + (i + 1)));
    var visitors = isNum(m.visitors) ? m.visitors : null, starts = isNum(m.starts) ? m.starts : null, completions = isNum(m.completions) ? m.completions : null;
    var emails = isNum(m.emails) ? m.emails : 0, qualified = isNum(m.qualified) ? m.qualified : null, meetings = isNum(m.meetings) ? m.meetings : null;
    var cost = isNum(m.cost) && m.cost >= 0 ? m.cost : null;
    var startRate = visitors && starts !== null ? starts / visitors : null;
    var completionRate = starts && completions !== null ? completions / starts : null;
    var captureRate = visitors ? emails / visitors : null;
    var qualifiedShare = emails && qualified !== null ? qualified / emails : null;
    var costPerEmail = cost !== null && emails ? cost / emails : null;
    var costPerQualified = cost !== null && qualified ? cost / qualified : null;
    var findings = [];
    var add = function (level, id, text) { findings.push({ level: level, id: id, text: text }); };
    if (qualified === null) add('fix', 'no-qualified', 'No qualified count. Score the emails against your ICP (the inputs they gave, or their domain) before judging anything; downloads are not leads.');
    if (startRate !== null && startRate < START_MIN) add('improve', 'page', Math.round(startRate * 100) + '% of visitors start it. Below ' + Math.round(START_MIN * 100) + '% (this engine\'s rule) the page is the problem: the promise, the first field, or the traffic source.');
    if (completionRate !== null && completionRate < COMPLETION_MIN) add('improve', 'flow', Math.round(completionRate * 100) + '% of starters finish. Below ' + Math.round(COMPLETION_MIN * 100) + '% (this engine\'s rule) the flow is the problem: too many inputs, or the email asked too early.');
    var verdict;
    if (emails < MIN_EMAILS) verdict = { level: 'too-early', text: emails + ' emails so far. Below ' + MIN_EMAILS + ' this engine does not judge; send more of the right traffic and read again.' };
    else if (qualifiedShare === null) verdict = { level: 'unjudged', text: 'Cannot judge without a qualified count.' };
    else if (qualifiedShare >= QUALIFIED_KEEP && (target === null || costPerQualified === null || costPerQualified <= target)) verdict = { level: 'keep', text: Math.round(qualifiedShare * 100) + '% of emails fit your buyer' + (costPerQualified !== null ? ' at ' + Math.round(costPerQualified).toLocaleString('en-US') + ' per qualified lead' : '') + '. Keep it, and point more of the same traffic at it.' };
    else if (qualifiedShare >= QUALIFIED_KEEP) verdict = { level: 'fix-cost', text: 'The leads fit (' + Math.round(qualifiedShare * 100) + '%) but cost ' + Math.round(costPerQualified).toLocaleString('en-US') + ' each against a target of ' + target.toLocaleString('en-US') + '. Cheaper traffic or a lighter build, not a different magnet.' };
    else if (qualifiedShare >= QUALIFIED_RETIRE) verdict = { level: 'fix-fit', text: Math.round(qualifiedShare * 100) + '% of emails fit your buyer. Re-aim it: narrow the promise to your buyer\'s problem, or add an input that puts off everyone else.' };
    else if (target !== null && costPerQualified !== null && costPerQualified <= target) verdict = { level: 'fix-fit', text: 'Qualified leads are cheap (' + Math.round(costPerQualified).toLocaleString('en-US') + ' each) but only ' + Math.round(qualifiedShare * 100) + '% of the list fits your buyer. Segment the list before you email it, and re-aim the promise so the other ' + Math.round((1 - qualifiedShare) * 100) + '% stop signing up.' };
    else verdict = { level: 'retire', text: 'Only ' + Math.round(qualifiedShare * 100) + '% of emails fit your buyer. Below ' + Math.round(QUALIFIED_RETIRE * 100) + '% (this engine\'s rule) it is building the wrong list; retire it or rebuild it for the buyer.' };
    return { name: name, visitors: visitors, starts: starts, completions: completions, emails: emails, qualified: qualified, meetings: meetings, cost: cost,
      startRate: startRate, completionRate: completionRate, captureRate: captureRate, qualifiedShare: qualifiedShare, costPerEmail: costPerEmail, costPerQualified: costPerQualified,
      verdict: verdict, findings: findings };
  });
  return { targetCostPerQualified: target, magnets: rows };
}

// Strict numbers (AAJ engine audit, Nov 22, 2026). A number that is given must be a finite number in
// its range. A field left out, or blank, keeps its documented meaning; a word or a negative is refused
// by name, never read as 0 or as "not given". rules: [path, min, max, words]; "list[]" walks a list.
function strictNumbers(cfg, rules, fail) {
  rules.forEach(function (r) {
    var parts = r[0].split('.');
    (function walk(o, i, where) {
      if (o == null || typeof o !== 'object') return;
      var p = parts[i], list = p.slice(-2) === '[]', key = list ? p.slice(0, -2) : p;
      if (list) {
        if (Array.isArray(o[key])) o[key].forEach(function (x, j) { walk(x, i + 1, where + key + '[' + (j + 1) + '].'); });
        return;
      }
      if (i < parts.length - 1) { walk(o[key], i + 1, where + key + '.'); return; }
      var v = o[key];
      if (v == null || v === '') return;
      if (typeof v !== 'number' || !isFinite(v) || v < r[1] || v > r[2]) fail('"' + where + key + '" must be ' + r[3] + ' (got ' + JSON.stringify(v) + ').');
    })(cfg, 0, '');
  });
}

function run(cfg) {
  cfg = cfg || {};
  strictNumbers(cfg, [
    ['ideas[].minutesToValue', 0, Infinity, 'a number, 0 or more'],
    ['ideas[].buildHours', 0, Infinity, 'a number, 0 or more'],
    ['results.targetCostPerQualified', 0, Infinity, 'a number, 0 or more'],
    ['results.magnets[].visitors', 0, Infinity, 'a number, 0 or more'],
    ['results.magnets[].starts', 0, Infinity, 'a number, 0 or more'],
    ['results.magnets[].completions', 0, Infinity, 'a number, 0 or more'],
    ['results.magnets[].emails', 0, Infinity, 'a number, 0 or more'],
    ['results.magnets[].qualified', 0, Infinity, 'a number, 0 or more'],
    ['results.magnets[].meetings', 0, Infinity, 'a number, 0 or more'],
    ['results.magnets[].cost', 0, Infinity, 'a number, 0 or more']
  ], function (m) { throw inputError(m); });
  if (!cfg.ideas && !cfg.results) throw inputError('Give "ideas" to score, "results" to read, or both.');
  return {
    ideas: cfg.ideas ? scoreIdeas(cfg.ideas) : null,
    results: cfg.results ? readResults(cfg.results) : null,
    rules: { GATEABLE: GATEABLE, QUICK_MINUTES: QUICK_MINUTES, SLOW_MINUTES: SLOW_MINUTES, BIG_BUILD_HOURS: BIG_BUILD_HOURS, MIN_EMAILS: MIN_EMAILS,
      QUALIFIED_KEEP: QUALIFIED_KEEP, QUALIFIED_RETIRE: QUALIFIED_RETIRE, COMPLETION_MIN: COMPLETION_MIN, START_MIN: START_MIN },
  };
}
/* aaj:core:end */

/* ─────────────────────────── render ─────────────────────────── */
const pct = (v) => v == null ? 'n/a' : Math.round(v * 100) + '%';
const num = (v) => v == null ? 'n/a' : Math.round(v).toLocaleString('en-US');
function render(r) {
  const L = [];
  if (r.ideas) {
    L.push('Ideas: scored on AAJ\'s rules, ranked by score per ten build hours');
    r.ideas.ideas.forEach((x) => {
      L.push(`  ${x.name} (${x.kind}${x.gated ? ', gated' : ''}): ${x.score}/${x.maxScore}${x.buildHours ? ', ' + x.buildHours + ' h to build, ' + x.scorePerTenHours.toFixed(1) + ' per 10 h' : ''} [${x.status}]${x.scoreParts.length ? '; ' + x.scoreParts.join(', ') : ''}`);
      x.findings.forEach((f) => L.push(`     ${f.level === 'fix' ? '!' : '-'} ${f.text}`));
    });
    if (r.ideas.buildFirst) L.push(`  Build first: ${r.ideas.buildFirst}`);
    L.push('');
  }
  if (r.results) {
    const x = r.results;
    L.push('Results: on qualified leads, not downloads' + (x.targetCostPerQualified ? ' (target ' + num(x.targetCostPerQualified) + ' per qualified lead)' : ''));
    x.magnets.forEach((m) => {
      L.push(`  ${m.name}: ${num(m.visitors)} visitors -> ${num(m.starts)} starts (${pct(m.startRate)}) -> ${num(m.completions)} completions (${pct(m.completionRate)}) -> ${m.emails} emails (${pct(m.captureRate)} of visitors) -> ${m.qualified == null ? '?' : m.qualified} qualified (${pct(m.qualifiedShare)})${m.meetings != null ? ' -> ' + m.meetings + ' meetings' : ''}${m.costPerQualified != null ? '; ' + num(m.costPerQualified) + ' per qualified lead' : ''}`);
      m.findings.forEach((f) => L.push(`     ${f.level === 'fix' ? '!' : '-'} ${f.text}`));
      L.push(`     ${sentenceCase(m.verdict.level)}: ${m.verdict.text}`);
    });
  }
  return L.join('\n');
}

/* ─────────────────────────── cli ─────────────────────────── */
// Illustrative only: invented ideas and numbers.
const DEMO = {
  ideas: [
    { name: 'Churn & NRR calculator', kind: 'tool', problem: 'Founders cannot tell whether their retention is good enough to raise on', minutesToValue: 5, reusable: true, icpOnly: true, qualifyingInputs: true, nextStep: 'Retention audit call', gated: false, buildHours: 30 },
    { name: 'The Ultimate Guide to SaaS Marketing', kind: 'guide', problem: '', minutesToValue: 45, reusable: false, icpOnly: false, gated: true, buildHours: 25 },
    { name: 'Board marketing slide template', kind: 'template', problem: 'Marketing leads rebuild the board slide every quarter from scratch', minutesToValue: 20, reusable: true, icpOnly: true, qualifyingInputs: false, nextStep: 'KPI report tool', gated: true, buildHours: 12 },
    { name: 'Marketing maturity assessment', kind: 'assessment', problem: 'Seed founders do not know which marketing gap to fix first', minutesToValue: 8, reusable: false, icpOnly: true, qualifyingInputs: true, nextStep: 'Growth audit', gated: true, buildHours: 120 },
  ],
  results: {
    targetCostPerQualified: 60,
    magnets: [
      { name: 'Churn & NRR calculator', visitors: 1400, starts: 610, completions: 480, emails: 130, qualified: 61, meetings: 7, cost: 2400 },
      { name: 'The Ultimate Guide to SaaS Marketing', visitors: 3900, starts: 700, completions: 700, emails: 700, qualified: 90, meetings: 2, cost: 3100 },
      { name: 'Board marketing slide template', visitors: 260, starts: 40, completions: 15, emails: 15, qualified: 12, cost: 400 },
    ],
  },
};

function main() {
  const arg = process.argv[2] === '--demo' ? undefined : process.argv[2];
  if (arg === '--help' || arg === '-h') {
    console.log(require('fs').readFileSync(__filename, 'utf8').split('*/')[0].replace(/^#!.*\n/, '').replace(/^\/\*/, ''));
    process.exit(0);
  }
  let cfg;
  if (arg) {
    try { cfg = JSON.parse(arg); } catch (e) { console.error('error: Invalid JSON. Run --help for the schema.\n       ' + e.message); process.exit(1); }
    strictShapes(cfg, shapeRules());
    strictLimits(cfg, limitRules());
  } else {
    cfg = DEMO;
    console.log('(no config, so a demo: four invented magnet ideas, and the results of three live ones)\n');
  }
  try { console.log(render(run(cfg))); }
  catch (e) {
    if (!e.isInputError) throw e;
    console.error('error: ' + e.message);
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
    ['ideas', 'list'],
    ['ideas[]', 'object'],
    ['results.magnets', 'list'],
    ['ideas[].name', 'text'],
    ['results.magnets[]', 'object'],
    ['results.magnets[].name', 'text'],
    ['ideas[].kind', 'text']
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

// Number limits (AAJ engine audit, Dec 11, 2026). No number in the input may be larger than
// 1,000,000,000,000, or smaller than minus that: past it the arithmetic is not readable. A count
// named in limitRules().whole must be a whole number, and a field in limitRules().caps has its own
// limit. Anything else is refused by name. "list[]" is each item of a list; "*" is each key.
function limitRules() {
  return { whole: ['results.magnets[].visitors', 'results.magnets[].starts', 'results.magnets[].completions', 'results.magnets[].emails', 'results.magnets[].qualified', 'results.magnets[].meetings'] };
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


// A verdict or label in sentence case, as house style has it: "not-viable", "NOT VIABLE" and
// "NOT VIABLE (pilot)" read "Not viable", "Not viable" and "Not viable (pilot)". Ordinary text keeps its acronyms.
function sentenceCase(s) {
  s = String(s);
  if (/[A-Z]/.test(s) && s === s.toUpperCase()) s = s.toLowerCase();
  else s = s.replace(/^[A-Z][A-Z'\u2019 -]*[A-Z](?=$| \(|:)/, (m) => m.toLowerCase());
  if (/^[a-z]+(?:-[a-z]+)+$/.test(s)) s = s.replace(/-/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}
if (require.main === module) main();

module.exports = { run, scoreIdeas, readResults, IDEA_KINDS, GATEABLE, QUICK_MINUTES, SLOW_MINUTES, BIG_BUILD_HOURS, MIN_EMAILS, QUALIFIED_KEEP, QUALIFIED_RETIRE, COMPLETION_MIN, START_MIN, MAX_SCORE };
