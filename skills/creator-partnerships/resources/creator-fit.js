#!/usr/bin/env node
/*
 * AAJ Creator Partnerships: engine
 * Part of the "creator-partnerships" Agent Skill.
 *
 * AAJ's position: pay for the buyers a creator actually reaches, not for their
 * follower count, and judge the result on what it sold: tracked and
 * self-reported, rather than on views. The engine compares creators on your
 * own shortlist against each other, so it needs no outside benchmark.
 *
 * Usage
 *   node creator-fit.js                    # demo
 *   node creator-fit.js '<json-config>'    # your own
 *   node creator-fit.js --help
 *
 * Config (JSON): "shortlist", "contract", "results": any or all
 *
 *   {
 *     "shortlist": [
 *       { "name": "Creator A", "platform": "YouTube", "followers": 180000,
 *         "avgViews": 42000,                 // median views on recent posts (not followers)
 *         "avgEngagements": 1900,            // likes + comments + shares on those posts
 *         "audienceMatchShare": 0.35,        // share of their audience that fits your buyer
 *         "audienceMatchSource": "creator's analytics screenshot, Sep 2026",
 *         "recentPosts": 20, "sponsoredPosts": 6,
 *         "disclosesSponsorships": true | false | "unknown",
 *         "fee": 4000 }
 *     ],
 *     "contract": { "deliverables": true, "disclosure": true, "approval": true, "usageRights": false,
 *                   "exclusivity": false, "tracking": true, "payment": true, "underperformance": false },
 *     "results": {
 *       "targetCpa": 250,
 *       "creators": [ { "name": "Creator A", "fee": 4000, "trackedConversions": 11, "surveyMentions": 6 } ]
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
var SPONSORED_SHARE_MAX = 0.5;  // above this share of recent posts sponsored, the feed is an ad feed
var MIN_CONVERSIONS = 5;        // below this many attributed conversions, a creator's result is too early to judge
var CONTRACT_TERMS = [
  { id: 'deliverables', label: 'Deliverables and dates', why: 'What is posted, on which channel, in what format, and when.' },
  { id: 'disclosure', label: 'Disclosure wording and placement', why: 'The FTC expects the connection to be disclosed clearly, placed with the endorsement itself and not only in a bio or behind "more"; in video, in the video. Brands are expected to train and monitor the people who promote them.' },
  { id: 'approval', label: 'Review before posting', why: 'You see the post before it goes live, for accuracy of claims and for the disclosure.' },
  { id: 'usageRights', label: 'Usage rights', why: 'Whether you may reuse the content in ads or on your site, where, and for how long.' },
  { id: 'exclusivity', label: 'Exclusivity window', why: 'Whether they can promote a direct competitor, and for how long.' },
  { id: 'tracking', label: 'Tracking', why: 'A unique discount code and a tagged link per creator, so results can be attributed.' },
  { id: 'payment', label: 'Payment terms', why: 'Amount, schedule, and what triggers payment.' },
  { id: 'underperformance', label: 'If a post is removed or underdelivers', why: 'What happens if the post comes down early or a deliverable is missed.' },
];

function inputError(msg) { var e = new Error(msg); e.isInputError = true; return e; }
function isNum(v) { return typeof v === 'number' && isFinite(v); }

function scoreShortlist(list) {
  if (!Array.isArray(list) || !list.length) throw inputError('"shortlist" needs at least one creator.');
  var rows = list.map(function (c, i) {
    var name = String(c.name || ('Creator ' + (i + 1)));
    if (!isNum(c.fee) || c.fee <= 0) throw inputError('"' + name + '" needs a fee greater than 0.');
    var findings = [];
    var add = function (level, id, text) { findings.push({ level: level, id: id, text: text }); };
    var reach = null, reachBasis = null;
    if (isNum(c.avgViews) && c.avgViews > 0) { reach = c.avgViews; reachBasis = 'views'; }
    else if (isNum(c.followers) && c.followers > 0) {
      reach = c.followers; reachBasis = 'followers';
      add('fix', 'followers-only', 'Only a follower count was given. A follower count is not how many people see a post; ask for median views on their last ten posts.');
    } else throw inputError('"' + name + '" needs avgViews (preferred) or followers.');
    var match = isNum(c.audienceMatchShare) && c.audienceMatchShare >= 0 && c.audienceMatchShare <= 1 ? c.audienceMatchShare : null;
    if (match === null) add('fix', 'no-audience-data', 'No audience match share. Ask for the audience breakdown from their platform analytics (location, age, job or industry where available) and count the share that fits your buyer.');
    else if (!String(c.audienceMatchSource || '').trim()) add('improve', 'audience-unsourced', 'The audience match share has no source. A media-kit claim is not the same as a screenshot of their analytics.');
    var sponsoredShare = isNum(c.recentPosts) && c.recentPosts > 0 && isNum(c.sponsoredPosts) ? c.sponsoredPosts / c.recentPosts : null;
    if (sponsoredShare !== null && sponsoredShare > SPONSORED_SHARE_MAX) add('improve', 'ad-feed', Math.round(sponsoredShare * 100) + '% of their recent posts are sponsored. Before paying for one, compare how their sponsored posts perform against their own; this engine flags anything above ' + Math.round(SPONSORED_SHARE_MAX * 100) + '%.');
    if (c.disclosesSponsorships === false) add('fix', 'no-disclosure', 'Their past sponsored posts do not disclose the paid relationship. The FTC expects clear disclosure, and expects brands to monitor the people promoting them: make disclosure a written term or pass.');
    else if (c.disclosesSponsorships !== true) add('improve', 'disclosure-unknown', 'Check three of their past sponsored posts for a clear disclosure placed with the endorsement, not only in a bio or behind "more".');
    var engagementPerView = isNum(c.avgEngagements) && reach ? c.avgEngagements / reach : null;
    var matched = match !== null ? reach * match : null;
    var costPerThousandMatched = matched ? c.fee / matched * 1000 : null;
    return { name: name, platform: String(c.platform || ''), fee: c.fee, reach: reach, reachBasis: reachBasis, audienceMatchShare: match,
      matchedReach: matched, costPerThousandMatched: costPerThousandMatched, engagementPerView: engagementPerView,
      sponsoredShare: sponsoredShare, findings: findings };
  });
  var comparable = rows.filter(function (r) { return r.costPerThousandMatched !== null && r.reachBasis === 'views'; });
  var best = comparable.slice().sort(function (a, b) { return a.costPerThousandMatched - b.costPerThousandMatched; })[0] || null;
  var engs = comparable.map(function (r) { return r.engagementPerView; }).filter(isNum).sort(function (a, b) { return a - b; });
  var medianEng = engs.length ? (engs.length % 2 ? engs[(engs.length - 1) / 2] : (engs[engs.length / 2 - 1] + engs[engs.length / 2]) / 2) : null;
  rows.forEach(function (r) {
    r.vsBest = best && r.costPerThousandMatched !== null && r.reachBasis === 'views' ? r.costPerThousandMatched / best.costPerThousandMatched : null;
    r.engagementVsShortlist = medianEng && isNum(r.engagementPerView) && comparable.length >= 3 ? r.engagementPerView / medianEng : null;
    var blocking = r.findings.some(function (f) { return f.level === 'fix'; });
    r.status = blocking ? 'needs-data' : 'comparable';
  });
  rows.sort(function (a, b) {
    if (a.status !== b.status) return a.status === 'comparable' ? -1 : 1;
    return (a.costPerThousandMatched == null ? Infinity : a.costPerThousandMatched) - (b.costPerThousandMatched == null ? Infinity : b.costPerThousandMatched);
  });
  return { creators: rows, bestValue: best ? best.name : null };
}

function checkContract(c) {
  c = c || {};
  var missing = CONTRACT_TERMS.filter(function (t) { return c[t.id] !== true; });
  return { terms: CONTRACT_TERMS.map(function (t) { return { id: t.id, label: t.label, why: t.why, agreed: c[t.id] === true }; }),
    missing: missing.map(function (t) { return t.id; }), ready: missing.length === 0 };
}

function readResults(res) {
  res = res || {};
  var list = Array.isArray(res.creators) ? res.creators : [];
  if (!list.length) throw inputError('"results.creators" needs at least one creator.');
  var target = isNum(res.targetCpa) && res.targetCpa > 0 ? res.targetCpa : null;
  var rows = list.map(function (c, i) {
    var name = String(c.name || ('Creator ' + (i + 1)));
    if (!isNum(c.fee) || c.fee < 0) throw inputError('"' + name + '" needs a fee.');
    var tracked = isNum(c.trackedConversions) && c.trackedConversions >= 0 ? c.trackedConversions : 0;
    var survey = isNum(c.surveyMentions) && c.surveyMentions >= 0 ? c.surveyMentions : 0;
    var cpaTracked = tracked ? c.fee / tracked : null;
    // Survey mentions can overlap with tracked conversions (someone used the code AND named the
    // creator), so tracked + survey is an upper bound on conversions and gives a floor on cost.
    var cpaFloor = tracked + survey ? c.fee / (tracked + survey) : null;
    var verdict;
    if (tracked + survey < MIN_CONVERSIONS) verdict = { level: 'too-early', text: 'Fewer than ' + MIN_CONVERSIONS + ' conversions from tracking and survey combined: too few to judge. This engine treats ' + MIN_CONVERSIONS + ' as the floor.' };
    else if (!target) verdict = { level: 'no-target', text: 'Set a target cost per acquisition to get a keep, renegotiate or drop call.' };
    else if (cpaTracked !== null && cpaTracked <= target) verdict = { level: 'keep', text: 'Tracked conversions alone come in at or under target. Keep, and consider a longer arrangement.' };
    else if (cpaFloor !== null && cpaFloor <= target) verdict = { level: 'renegotiate', text: 'Only hits target if every survey mention is counted as extra. Renegotiate toward a lower fixed fee plus a per-conversion payment, or run once more with a stronger offer.' };
    else verdict = { level: 'drop', text: 'Over target even counting every survey mention. Drop, or change the offer before trying again.' };
    return { name: name, fee: c.fee, tracked: tracked, survey: survey, cpaTracked: cpaTracked, cpaFloor: cpaFloor, verdict: verdict };
  });
  var totalFee = rows.reduce(function (a, r) { return a + r.fee; }, 0);
  var totalTracked = rows.reduce(function (a, r) { return a + r.tracked; }, 0);
  return { targetCpa: target, creators: rows, totalFee: totalFee, totalTracked: totalTracked,
    blendedCpaTracked: totalTracked ? totalFee / totalTracked : null };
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
    ['shortlist[].followers', 0, Infinity, 'a number, 0 or more'],
    ['shortlist[].avgViews', 0, Infinity, 'a number, 0 or more'],
    ['shortlist[].avgEngagements', 0, Infinity, 'a number, 0 or more'],
    ['shortlist[].recentPosts', 0, Infinity, 'a number, 0 or more'],
    ['shortlist[].sponsoredPosts', 0, Infinity, 'a number, 0 or more'],
    ['shortlist[].fee', 0, Infinity, 'a number, 0 or more'],
    ['shortlist[].audienceMatchShare', 0, 1, 'a share from 0 to 1'],
    ['results.targetCpa', 0, Infinity, 'a number, 0 or more'],
    ['results.creators[].fee', 0, Infinity, 'a number, 0 or more'],
    ['results.creators[].trackedConversions', 0, Infinity, 'a number, 0 or more'],
    ['results.creators[].surveyMentions', 0, Infinity, 'a number, 0 or more']
  ], function (m) { throw inputError(m); });
  if (!cfg.shortlist && !cfg.contract && !cfg.results) throw inputError('Give a "shortlist", a "contract", "results", or any combination.');
  return {
    shortlist: cfg.shortlist ? scoreShortlist(cfg.shortlist) : null,
    contract: cfg.contract ? checkContract(cfg.contract) : null,
    results: cfg.results ? readResults(cfg.results) : null,
    rules: { SPONSORED_SHARE_MAX: SPONSORED_SHARE_MAX, MIN_CONVERSIONS: MIN_CONVERSIONS },
  };
}
/* aaj:core:end */

/* ─────────────────────────── render ─────────────────────────── */
const money = (v) => v == null ? '-' : Math.round(v).toLocaleString('en-US');
function render(r) {
  const L = [];
  if (r.shortlist) {
    L.push('Shortlist: cost per thousand people who fit your buyer');
    r.shortlist.creators.forEach((c) => {
      const cost = c.costPerThousandMatched == null ? 'needs data' : money(c.costPerThousandMatched) + ' per 1,000 matched' + (c.vsBest && c.vsBest > 1.05 ? ` (${c.vsBest.toFixed(1)}x the best on this list)` : c.vsBest ? ' (best on this list)' : '');
      L.push(`  ${c.name}${c.platform ? ' (' + c.platform + ')' : ''}: fee ${money(c.fee)}, reach ${money(c.reach)} ${c.reachBasis}, match ${c.audienceMatchShare == null ? '-' : Math.round(c.audienceMatchShare * 100) + '%'}; ${cost}`);
      c.findings.forEach((f) => L.push(`     ${f.level === 'fix' ? '!' : '-'} ${f.text}`));
    });
    L.push('');
  }
  if (r.contract) {
    L.push(r.contract.ready ? 'Contract: all eight terms agreed' : 'Contract: missing terms');
    r.contract.terms.filter((t) => !t.agreed).forEach((t) => L.push(`  ! ${t.label}: ${t.why}`));
    L.push('');
  }
  if (r.results) {
    const x = r.results;
    L.push('Results' + (x.targetCpa ? ', target cost per acquisition ' + money(x.targetCpa) : ''));
    x.creators.forEach((c) => {
      L.push(`  ${c.name}: ${c.tracked} tracked + ${c.survey} survey mentions; ${c.cpaTracked == null ? '-' : money(c.cpaTracked)} per tracked conversion (${c.cpaFloor == null ? '-' : money(c.cpaFloor)} counting survey mentions)`);
      L.push(`     ${sentenceCase(c.verdict.level)}: ${c.verdict.text}`);
    });
  }
  return L.join('\n');
}

/* ─────────────────────────── cli ─────────────────────────── */
// Illustrative only: invented creators and numbers.
const DEMO = {
  shortlist: [
    { name: 'Ops Weekly (newsletter + YouTube)', platform: 'YouTube', followers: 95000, avgViews: 21000, avgEngagements: 900,
      audienceMatchShare: 0.45, audienceMatchSource: "creator's YouTube analytics screenshot", recentPosts: 20, sponsoredPosts: 5, disclosesSponsorships: true, fee: 3000 },
    { name: 'Startup Finance Daily', platform: 'LinkedIn', followers: 240000, avgViews: 38000, avgEngagements: 700,
      audienceMatchShare: 0.2, audienceMatchSource: 'LinkedIn creator analytics export', recentPosts: 30, sponsoredPosts: 19, disclosesSponsorships: 'unknown', fee: 4500 },
    { name: 'The Bootstrapped CFO', platform: 'Podcast', followers: 60000, fee: 2500, disclosesSponsorships: true },
  ],
  contract: { deliverables: true, disclosure: true, approval: true, usageRights: false, exclusivity: false, tracking: true, payment: true, underperformance: false },
  results: {
    targetCpa: 250,
    creators: [
      { name: 'Ops Weekly (newsletter + YouTube)', fee: 3000, trackedConversions: 14, surveyMentions: 5 },
      { name: 'Startup Finance Daily', fee: 4500, trackedConversions: 9, surveyMentions: 12 },
      { name: 'The Bootstrapped CFO', fee: 2500, trackedConversions: 1, surveyMentions: 2 },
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
    console.log('(no config, so a demo: three invented creators, a draft contract, and the results after one round)\n');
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
    ['shortlist', 'list'],
    ['results.creators', 'list'],
    ['shortlist[]', 'object'],
    ['results.creators[]', 'object'],
    ['shortlist[].name', 'text'],
    ['shortlist[].platform', 'text'],
    ['results.creators[].name', 'text']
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
  return { whole: ['shortlist[].followers', 'shortlist[].recentPosts', 'shortlist[].sponsoredPosts', 'results.creators[].trackedConversions', 'results.creators[].surveyMentions'] };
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

module.exports = { run, scoreShortlist, checkContract, readResults, CONTRACT_TERMS, SPONSORED_SHARE_MAX, MIN_CONVERSIONS };
