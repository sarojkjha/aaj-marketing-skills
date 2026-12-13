#!/usr/bin/env node
/*
 * AAJ Marketing Report: engine
 * Part of the "marketing-report" Agent Skill.
 *
 * Rolls one period of raw marketing numbers into a board-ready KPI snapshot:
 * stage-by-stage funnel conversion, CAC and cost-per-lead, marketing efficiency
 * (new revenue : spend and pipeline : spend), target attainment, and (when a
 * prior period is supplied) the period-over-period deltas and a few flags.
 *
 * Usage
 *   node marketing-report.js                  # demo
 *   node marketing-report.js '<json-config>'  # custom
 *   node marketing-report.js --help
 *
 * Config (JSON): supply what you have; metrics compute only where inputs allow.
 *   { "period":"Q2 2026",
 *     "spend":120000,           // marketing / S&M spend in the period
 *     "sessions":90000,         // funnel volumes (any subset, in this order):
 *     "leads":2600,
 *     "mqls":900,
 *     "sqls":320,
 *     "opps":140,
 *     "wins":34,
 *     "newRevenue":510000,      // new bookings / ARR / revenue won in the period
 *     "pipelineCreated":1300000,// $ pipeline created in the period (optional)
 *     "target":600000,          // revenue target for the period (optional)
 *     "prior": { ...same fields for the previous period... } }  // optional → deltas
 *
 * Note: new-revenue : spend is an efficiency read, not a true ROI. Revenue often
 * lags the spend that created it, and attribution is imperfect. Present it as a
 * ratio with that caveat, not as return on investment.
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

var STAGES = [
  ['sessions','Sessions'], ['leads','Leads'], ['mqls','MQLs'],
  ['sqls','SQLs'], ['opps','Opportunities'], ['wins','Wins']
];

// A miscased field such as "MQLs" used to be dropped without a word and the report came out
// empty. Unknown fields, non-numbers and a funnel that grows downstream now stop the run.
var FIELDS = ['period','spend','sessions','leads','mqls','sqls','opps','wins','newRevenue','pipelineCreated','target'];
function validateBlock(c, where, allowPrior){
  var errs = [];
  var known = FIELDS.concat(allowPrior ? ['prior'] : []);
  var unknown = Object.keys(c).filter(function(k){ return known.indexOf(k) < 0; });
  if (unknown.length) errs.push(where + 'Unrecognised field' + (unknown.length > 1 ? 's' : '') + ': ' + unknown.map(function(k){ return '"' + k + '"'; }).join(', ') + '. Expected: ' + known.join(', ') + '.');
  FIELDS.slice(1).forEach(function(k){
    if (c[k] != null && (typeof c[k] !== 'number' || !isFinite(c[k]) || c[k] < 0)) errs.push(where + '"' + k + '" must be a number, 0 or more.');
  });
  if (!FIELDS.slice(1).some(function(k){ return typeof c[k] === 'number'; })) errs.push(where + 'Give at least one number, such as spend, leads or newRevenue.');
  var prev = null;
  STAGES.forEach(function(s){
    var v = c[s[0]];
    if (typeof v !== 'number') return;
    if (prev && v > prev.v) errs.push(where + s[1] + ' (' + v + ') is more than ' + prev.label + ' (' + prev.v + '); each funnel stage should be no larger than the one before it.');
    prev = { v: v, label: s[1] };
  });
  return errs;
}
function validate(c){
  if (!c || typeof c !== 'object' || Array.isArray(c)) return ['The input must be a JSON object.'];
  var errs = validateBlock(c, '', true);
  if (c.prior != null){
    if (typeof c.prior !== 'object' || Array.isArray(c.prior)) errs.push('"prior" is an object with the same fields for the previous period.');
    else errs = errs.concat(validateBlock(c.prior, 'prior: ', false));
  }
  return errs;
}

function money(n){ return '$' + Math.round(n).toLocaleString('en-US'); }
function one(n){ return (Math.round(n*10)/10).toLocaleString('en-US'); }
function pct(n){ return (Math.round(n*10)/10).toLocaleString('en-US') + '%'; }
function signed(n){ return (n>=0?'+':'') + one(n) + '%'; }
function pctA(n){ return (n<1 ? Math.round(n*100)/100 : Math.round(n*10)/10).toLocaleString('en-US') + '%'; }

function funnel(c){
  var stages = [];
  STAGES.forEach(function(s){ if (c[s[0]] != null) stages.push({ key:s[0], label:s[1], value:c[s[0]] }); });
  var rates = [];
  for (var i=1;i<stages.length;i++){
    var a = stages[i-1], b = stages[i];
    rates.push({ from:a.label, to:b.label, pct: a.value>0 ? b.value/a.value*100 : null });
  }
  var overall = null;
  if (stages.length>=2 && stages[0].value>0 && stages[stages.length-1].key==='wins'){
    overall = stages[stages.length-1].value / stages[0].value * 100;
  }
  return { stages:stages, rates:rates, overall:overall, first: stages[0], last: stages[stages.length-1] };
}

function compute(c){
  var f = funnel(c);
  var wins = c.wins != null ? c.wins : null;
  var cac = (c.spend != null && wins) ? c.spend / wins : null;
  var cpl = (c.spend != null && c.leads) ? c.spend / c.leads : null;
  var revToSpend = (c.newRevenue != null && c.spend) ? c.newRevenue / c.spend : null;
  var pipeToSpend = (c.pipelineCreated != null && c.spend) ? c.pipelineCreated / c.spend : null;
  var attainment = (c.newRevenue != null && c.target) ? c.newRevenue / c.target * 100 : null;
  return { period: c.period || null, spend: c.spend, newRevenue: c.newRevenue,
           funnel: f, cac: cac, cpl: cpl, revToSpend: revToSpend,
           pipeToSpend: pipeToSpend, attainment: attainment, wins: wins };
}

// A change needs both numbers. Without the current one, a missing CAC read as -100% ("acquisition
// got more efficient") and a missing spend as NaN%.
function delta(cur, prior){ return (cur != null && prior != null && prior !== 0) ? (cur - prior) / Math.abs(prior) * 100 : null; }

function deltas(c){
  if (!c.prior) return null;
  var cur = compute(c), pr = compute(c.prior);
  var d = {};
  d.spend = delta(cur.spend, pr.spend);
  d.newRevenue = delta(cur.newRevenue, pr.newRevenue);
  d.wins = delta(cur.wins, pr.wins);
  d.cac = delta(cur.cac, pr.cac);
  d.revToSpend = delta(cur.revToSpend, pr.revToSpend);
  var sameFirst = cur.funnel.first && pr.funnel.first && cur.funnel.first.key === pr.funnel.first.key;
  d.overall = sameFirst ? delta(cur.funnel.overall, pr.funnel.overall) : null;
  return d;
}

function verdict(c){
  var r = compute(c), d = deltas(c), L = [];
  if (r.attainment != null){
    if (r.attainment >= 100) L.push('\u2713 Attainment ' + pct(r.attainment) + ': target met.');
    else if (r.attainment >= 80) L.push('\u25bc Attainment ' + pct(r.attainment) + ': short of target; close the gap or reset expectations.');
    else L.push('\u2717 Attainment ' + pct(r.attainment) + ': well below target.');
  }
  if (r.revToSpend != null){
    if (r.revToSpend >= 1) L.push('\u2022 New revenue : spend ' + one(r.revToSpend) + '\u00d7 this period (efficiency read: revenue can lag the spend that created it).');
    else L.push('\u25bc New revenue : spend ' + one(r.revToSpend) + '\u00d7, below 1\u00d7 in-period; check the sales-cycle lag before judging.');
  }
  if (d && d.cac != null){
    if (d.cac <= 0) L.push('\u2198 CAC ' + signed(d.cac) + ' vs prior: acquisition got more efficient.');
    else L.push('\u2197 CAC ' + signed(d.cac) + ' vs prior: acquisition got pricier; find where.');
  }
  if (d && d.overall != null){
    if (d.overall >= 0) L.push('\u2197 Funnel conversion ' + signed(d.overall) + ' vs prior.');
    else L.push('\u2198 Funnel conversion ' + signed(d.overall) + ' vs prior: a stage is leaking; check the stage rates.');
  }
  if (r.funnel.rates.length){
    L.push('\u2022 Report each stage rate with its own trend: don\'t compare a Sessions\u2192Leads rate to an MQL\u2192SQL rate; they\'re different orders of magnitude.');
  }
  return L;
}

function render(c){
  var r = compute(c), d = deltas(c);
  var out = [];
  out.push('');
  out.push('AAJ Marketing Report' + (r.period ? ': ' + r.period : ''));
  out.push('-'.repeat(56));
  out.push('Spend                   ' + (r.spend!=null?money(r.spend):'\u2014') + (d&&d.spend!=null?'   ('+signed(d.spend)+' vs prior)':''));
  out.push('New revenue             ' + (r.newRevenue!=null?money(r.newRevenue):'\u2014') + (d&&d.newRevenue!=null?'   ('+signed(d.newRevenue)+')':''));
  out.push('Wins                    ' + (r.wins!=null?one(r.wins):'\u2014') + (d&&d.wins!=null?'   ('+signed(d.wins)+')':''));
  out.push('CAC                     ' + (r.cac!=null?money(r.cac):'\u2014') + (d&&d.cac!=null?'   ('+signed(d.cac)+')':''));
  out.push('Cost per lead           ' + (r.cpl!=null?money(r.cpl):'\u2014'));
  out.push('New revenue : spend     ' + (r.revToSpend!=null?one(r.revToSpend)+'\u00d7':'\u2014'));
  out.push('Pipeline : spend        ' + (r.pipeToSpend!=null?one(r.pipeToSpend)+'\u00d7':'\u2014'));
  out.push('Target attainment       ' + (r.attainment!=null?pct(r.attainment):'\u2014'));
  out.push('');
  out.push('Funnel');
  r.funnel.stages.forEach(function(s){ out.push('  ' + (s.label+':').padEnd(16) + one(s.value)); });
  r.funnel.rates.forEach(function(x){ if (x.pct!=null) out.push('  ' + (x.from+'\u2192'+x.to).padEnd(24) + pct(x.pct)); });
  if (r.funnel.overall!=null) out.push('  ' + 'Overall\u2192Win'.padEnd(24) + pctA(r.funnel.overall) + (d&&d.overall!=null?'   ('+signed(d.overall)+')':''));
  out.push('');
  verdict(c).forEach(function(l){ out.push(l); });
  out.push('');
  out.push('--- JSON ---');
  out.push(JSON.stringify({
    period: r.period,
    spend: r.spend, newRevenue: r.newRevenue, wins: r.wins,
    cac: r.cac!=null?Math.round(r.cac):null,
    costPerLead: r.cpl!=null?Math.round(r.cpl):null,
    newRevenueToSpend: r.revToSpend!=null?Math.round(r.revToSpend*100)/100:null,
    pipelineToSpend: r.pipeToSpend!=null?Math.round(r.pipeToSpend*100)/100:null,
    targetAttainmentPct: r.attainment!=null?Math.round(r.attainment*10)/10:null,
    funnelRates: r.funnel.rates.map(function(x){ return { step:x.from+'->'+x.to, pct:x.pct!=null?Math.round(x.pct*10)/10:null }; }),
    overallConversionPct: r.funnel.overall!=null?Math.round(r.funnel.overall*100)/100:null,
    deltasVsPrior: d
  }, null, 2));
  return out.join('\n');
}

var arg = process.argv[2] === '--demo' ? undefined : process.argv[2];
if (arg === '--help' || arg === '-h'){ console.log(require('fs').readFileSync(__filename,'utf8').split('*/')[0].replace(/^\/\*/,'')); process.exit(0); }
var cfg;
if (arg){ try { cfg = JSON.parse(arg); } catch(e){ console.error('Invalid JSON. Run --help for the schema.\n'+e.message); process.exit(1); } }
else {
  cfg = { period:'Q2 2026', spend:120000, sessions:90000, leads:2600, mqls:900, sqls:320, opps:140, wins:34,
          newRevenue:510000, pipelineCreated:1300000, target:600000,
          prior:{ spend:110000, sessions:85000, leads:2400, mqls:820, sqls:300, opps:120, wins:28, newRevenue:420000 } };
  console.log('(no config, demo: Q2 2026 with a prior-period comparison)');
}
strictShapes(cfg, shapeRules());
strictLimits(cfg, limitRules());
var problems = validate(cfg);
if (problems.length){ console.error(problems.join('\n') + '\nRun --help for the input shape.'); process.exit(1); }
console.log(render(cfg));

module.exports = { compute, deltas, verdict };

// Strict shapes (AAJ engine audit, Dec 11, 2026). Before the engine reads its input, the input must be
// an object, and every list, object, number and piece of text named in shapeRules() is checked: a list
// is a list, an item in a list is never null, an object is never a list, and text is text. Anything else
// is refused by name, never crashed on or printed as [object Object]. A field left out, null or ""
// keeps its documented meaning: it is read as left out. "list[]" is each item of a list, counted
// from 1 in a refusal; "*" is each key of an object. An engine that reports its own errors passes fail.
function shapeRules() {
  return [
    ['period', 'text']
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

// Number limits (AAJ engine audit, Dec 12, 2026). No number in the input may be larger than
// 1,000,000,000,000, or smaller than minus that: past it the arithmetic is not readable. A count
// named in limitRules().whole must be a whole number, and a field in limitRules().caps has its own
// limit. Anything else is refused by name. "list[]" is each item of a list; "*" is each key.
function limitRules() {
  return { whole: ['sessions', 'leads', 'mqls', 'sqls', 'opps', 'wins', 'prior.sessions', 'prior.leads', 'prior.mqls', 'prior.sqls', 'prior.opps', 'prior.wins'] };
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
