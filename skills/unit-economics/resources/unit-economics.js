#!/usr/bin/env node
/*
 * AAJ Unit Economics Calculator: engine
 * Part of the "unit-economics" Agent Skill.
 *
 * Computes LTV, LTV:CAC, CAC payback, and a verdict against named reference
 * points for subscription, ecommerce, and services/contract models:
 *   LTV:CAC above 3:1 and CAC payback within 12 months: David Skok,
 *     "SaaS Metrics 2.0" (forentrepreneurs.com/saas-metrics-2/). SaaS guidance.
 *   CAC payback under 12 / 18 / 24 months for SMB / mid-market / enterprise:
 *     Bessemer Venture Partners, "Scaling to $100 Million" (2021).
 * There is no sourced payback guideline here for ecommerce or services, so the
 * engine compares those to your own paybackTargetMonths, if you give one.
 *
 * Usage
 *   node unit-economics.js                  # demo (subscription)
 *   node unit-economics.js '<json-config>'  # custom
 *   node unit-economics.js --help
 *
 * Config (JSON), provide the fields for your model:
 *   Subscription:
 *     { "model":"subscription", "arpaMonthly":500, "grossMargin":80,
 *       "churnMonthly":3, "cac":3000 }
 *     (churnMonthly is a percentage: 3 = 3%, 0.9 = 0.9%. Values below 0.1 are
 *      rejected as likely proportions; use "lifetimeMonths" for churn that low.)
 *     (alt: "lifetimeMonths":33 instead of churnMonthly; "cac" can be replaced
 *      by "adSpend"+"customers" to derive blended CAC; "arpaMonthly" can be
 *      replaced by "mrr"+"activeCustomers" to work ARPA out as MRR / customers)
 *   Ecommerce:
 *     { "model":"ecommerce", "aov":80, "grossMargin":60,
 *       "ordersPerYear":3, "retentionYears":2, "cac":40 }
 *   Services / contract:
 *     { "model":"services", "acv":12000, "grossMargin":55,
 *       "retentionYears":3, "cac":4000 }
 *   Optional, any model:
 *     "paybackTargetMonths": 9      your own payback bar (overrides the default)
 *     "segment": "smb"              subscription only: smb | midmarket | enterprise
 *                                   (uses Bessemer's 12 / 18 / 24-month bar)
 *     "targetLtvCac": 4             the LTV:CAC you want to hold (default 3,
 *                                   David Skok's reference point; at least 1)
 *
 * CAC ceiling: the most you can pay to win a customer and still hold:
 *   your LTV:CAC target:   LTV / target
 *   your payback bar:      monthly gross profit x the bar's months
 *                          (only when a payback bar applies)
 * The lower of the two is the ceiling. Both are arithmetic on your inputs;
 * the 3:1 and payback bars are the sourced reference points above.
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

function money(n){ return '$' + Math.round(n).toLocaleString('en-US'); }
function one(n){ return (Math.round(n*10)/10).toLocaleString('en-US'); }
// An input echoed back prints 0.000000000001, never 1e-12 (AAJ engine audit, Dec 13, 2026).
function plain(v){ return (typeof v === 'number' && v !== 0 && Math.abs(v) < 1e-6) ? v.toLocaleString('en-US', { maximumSignificantDigits: 6 }) : v; }
function money2(n){ return '$' + (Math.round(n*100)/100).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 }); }
// Show two decimals when one-decimal rounding would land on or cross a verdict
// threshold, so the printed number never contradicts the verdict beside it
// (e.g. 2.98 must not print as "3:1 is below 3:1").
function nearThreshold(n, thresholds){
  const r1 = Math.round(n*10)/10;
  return thresholds.some(t => (n < t && r1 >= t) || (n > t && r1 <= t));
}
function ratio(n){ return nearThreshold(n, [1, 3, 5]) ? n.toFixed(2) : one(n); }
function months(n, bar){ return (bar != null && nearThreshold(n, [bar])) ? n.toFixed(2) : one(n); }
function pct(p){ return p < 1 ? p.toFixed(2) : p.toFixed(1); }

function deriveCAC(c){
  if (c.cac != null) return c.cac;
  if (c.adSpend != null && c.customers) return c.adSpend / c.customers;
  return null;
}

// ARPA as given, or worked out from MRR and the number of paying customers.
function arpaOf(c){ return c.arpaMonthly != null ? c.arpaMonthly : c.mrr / c.activeCustomers; }

function compute(c){
  const gm = (c.grossMargin != null ? c.grossMargin : 100) / 100;
  const cac = deriveCAC(c);
  let ltv, monthlyGP, lifetimeLabel;

  if (c.model === 'ecommerce') {
    const freq = c.ordersPerYear != null ? c.ordersPerYear : 1;
    const years = c.retentionYears != null ? c.retentionYears : 1;
    ltv = c.aov * gm * freq * years;
    monthlyGP = (c.aov * gm * freq) / 12;            // gross profit per month
    lifetimeLabel = `${one(freq)} orders/yr × ${one(years)} yr`;
  } else if (c.model === 'services') {
    const years = c.retentionYears != null ? c.retentionYears : 1;
    ltv = c.acv * gm * years;
    monthlyGP = (c.acv * gm) / 12;
    lifetimeLabel = `${one(years)} yr retention`;
  } else { // subscription
    const churn = c.churnMonthly != null ? c.churnMonthly / 100 : (c.lifetimeMonths ? 1 / c.lifetimeMonths : null);
    const lifeMonths = c.lifetimeMonths != null ? c.lifetimeMonths : (churn ? 1 / churn : null);
    monthlyGP = arpaOf(c) * gm;
    ltv = churn ? monthlyGP / churn : monthlyGP * (lifeMonths || 0);
    lifetimeLabel = churn ? `${pct(churn*100)}% monthly churn (~${one(lifeMonths)} mo lifetime)` : `${one(lifeMonths)} mo lifetime`;
  }

  const ltvCac = cac ? ltv / cac : null;
  const paybackMonths = (cac && monthlyGP > 0) ? cac / monthlyGP : null;
  return { ltv, cac, ltvCac, paybackMonths, monthlyGP, lifetimeLabel, gm };
}

const BESSEMER_PAYBACK = { smb: 12, midmarket: 18, enterprise: 24 };
const SEGMENT_LABEL = { smb: 'SMB', midmarket: 'mid-market', enterprise: 'enterprise' };

// Which payback bar applies, and where it comes from. null = no sourced bar.
function paybackBar(c, model){
  if (c.paybackTargetMonths != null) return { months: c.paybackTargetMonths, source: 'your own target' };
  if (model !== 'subscription') return null;
  if (c.segment) return { months: BESSEMER_PAYBACK[c.segment], source: `Bessemer's ${SEGMENT_LABEL[c.segment]} guideline` };
  return { months: 12, source: "David Skok's SaaS guidance" };
}

// The most CAC that still holds the LTV:CAC target and, when a payback bar
// applies, pays back within it. Arithmetic on the inputs, not a benchmark.
function cacCeiling(r, c, model){
  const target = c.targetLtvCac != null ? c.targetLtvCac : 3;
  const atRatio = { ratio: target, source: c.targetLtvCac != null ? 'your own target' : (model === 'subscription' ? "David Skok's reference point" : "David Skok's SaaS reference point"), cac: r.ltv / target };
  const bar = paybackBar(c, model);
  const withinPayback = bar && r.monthlyGP > 0 ? { months: bar.months, source: bar.source, cac: r.monthlyGP * bar.months } : null;
  const ceiling = withinPayback ? Math.min(atRatio.cac, withinPayback.cac) : atRatio.cac;
  return { atRatio, withinPayback, ceiling };
}

function verdict(r, c, model){
  const lines = [];
  if (r.ltvCac == null) { lines.push('• No CAC supplied: provide cac, or adSpend + customers, to assess efficiency.'); return lines; }
  const scope = model === 'subscription' ? '' : ` (SaaS guidance: a reference point for ${model}, not a benchmark for it)`;
  if (r.ltvCac >= 3) lines.push(`✓ LTV:CAC ${ratio(r.ltvCac)}:1 is at or above 3:1, David Skok's reference point${scope}.`);
  else if (r.ltvCac >= 1) lines.push(`▼ LTV:CAC ${ratio(r.ltvCac)}:1 is below 3:1, David Skok's reference point${scope}: lift LTV (retention, margin, ARPA) or cut CAC before scaling.`);
  else lines.push(`✗ LTV:CAC ${ratio(r.ltvCac)}:1 is below 1:1, so you lose money on every customer (arithmetic, not a benchmark). Fix unit economics before any spend increase.`);
  if (r.ltvCac >= 5) lines.push(`• At ${ratio(r.ltvCac)}:1, check whether you are under-investing: if demand exists, more spend may still pay back. (AAJ's read, not a benchmark.)`);

  if (r.paybackMonths != null){
    const bar = paybackBar(c, model);
    if (!bar) lines.push(`• CAC payback ${one(r.paybackMonths)} mo. No sourced payback guideline for ${model}: set "paybackTargetMonths" from your cash runway to get a verdict.`);
    else if (r.paybackMonths <= bar.months) lines.push(`✓ CAC payback ${months(r.paybackMonths, bar.months)} mo is within ${plain(bar.months)} months (${bar.source}).`);
    else lines.push(`▼ CAC payback ${months(r.paybackMonths, bar.months)} mo exceeds ${plain(bar.months)} months (${bar.source}): cash is tied up longer; watch burn.`);
  }
  const ce = cacCeiling(r, c, model);
  const gap = ce.ceiling - r.cac;
  const which = ce.withinPayback && ce.withinPayback.cac < ce.atRatio.cac ? `the ${plain(ce.withinPayback.months)}-month payback` : `${one(ce.atRatio.ratio)}:1`;
  lines.push(`• CAC ceiling ${money(ce.ceiling)}, set by ${which}: your CAC of ${money(r.cac)} is ${Math.abs(Math.round(gap)) < 1 ? 'at the ceiling' : `${money(Math.abs(gap))} ${gap > 0 ? 'under' : 'over'} it`}. (Arithmetic on your inputs, not a benchmark.)`);
  return lines;
}

const REFERENCES = [
  { figure: 'LTV:CAC above 3:1; CAC payback within 12 months', source: 'David Skok, SaaS Metrics 2.0', url: 'https://www.forentrepreneurs.com/saas-metrics-2/' },
  { figure: 'CAC payback under 12 / 18 / 24 months (SMB / mid-market / enterprise)', source: 'Bessemer Venture Partners, Scaling to $100 Million (2021)', url: 'https://www.bvp.com/atlas/scaling-to-100-million' }
];

function render(c){
  const r = compute(c);
  const out = [];
  out.push('');
  out.push(`AAJ Unit Economics: ${c.model || 'subscription'}`);
  out.push('-'.repeat(54));
  if ((c.model || 'subscription') === 'subscription' && c.arpaMonthly == null) out.push(`ARPA                    ${money2(arpaOf(c))}/mo   (MRR ${money(c.mrr)} / ${c.activeCustomers.toLocaleString('en-US')} customers)`);
  out.push(`Gross-margin LTV        ${money(r.ltv)}   (${r.lifetimeLabel})`);
  out.push(`Monthly gross profit    ${money(r.monthlyGP)}/customer`);
  out.push(`CAC                     ${r.cac != null ? money(r.cac) : '—'}`);
  out.push(`LTV : CAC               ${r.ltvCac != null ? ratio(r.ltvCac)+':1' : '—'}`);
  out.push(`CAC payback             ${r.paybackMonths != null ? months(r.paybackMonths, (paybackBar(c, c.model || 'subscription') || {}).months)+' mo' : '—'}`);
  const ce = cacCeiling(r, c, c.model || 'subscription');
  out.push(`Most CAC at ${(one(ce.atRatio.ratio)+':1 ').padEnd(12)}${money(ce.atRatio.cac)}   (LTV / ${one(ce.atRatio.ratio)}, ${ce.atRatio.source})`);
  if (ce.withinPayback) out.push(`Most CAC, ${(plain(ce.withinPayback.months)+'-mo payback ').padEnd(14)}${money(ce.withinPayback.cac)}   (monthly gross profit x ${plain(ce.withinPayback.months)}, ${ce.withinPayback.source})`);
  out.push('');
  verdict(r, c, c.model || 'subscription').forEach(l => out.push(l));
  out.push('');
  out.push('Reference points: ' + REFERENCES.map(x => `${x.source} (${x.url})`).join('; '));
  out.push('');
  out.push('--- JSON ---');
  out.push(JSON.stringify({
    model: c.model || 'subscription',
    ltv: Math.round(r.ltv), cac: r.cac != null ? Math.round(r.cac) : null,
    ltvCac: r.ltvCac != null ? Math.round(r.ltvCac*100)/100 : null,
    cacPaybackMonths: r.paybackMonths != null ? Math.round(r.paybackMonths*10)/10 : null,
    monthlyGrossProfit: Math.round(r.monthlyGP),
    arpaMonthly: (c.model || 'subscription') === 'subscription' ? Math.round(arpaOf(c)*100)/100 : undefined,
    cacCeiling: (ce2 => ({
      cac: Math.round(ce2.ceiling),
      atRatio: { ratio: ce2.atRatio.ratio, source: ce2.atRatio.source, cac: Math.round(ce2.atRatio.cac) },
      withinPayback: ce2.withinPayback ? { months: ce2.withinPayback.months, source: ce2.withinPayback.source, cac: Math.round(ce2.withinPayback.cac) } : null
    }))(cacCeiling(r, c, c.model || 'subscription')),
    paybackBar: (b => b ? { months: b.months, source: b.source } : null)(paybackBar(c, c.model || 'subscription')),
    references: REFERENCES
  }, null, 2));
  return out.join('\n');
}

// --- AAJ input validation ----------------------------------------------------
// Fail loudly on bad input. Without this, an unrecognised key name yields
// "LTV $NaN" and a wrong-but-confident verdict, which reads as a broken tool.
const SCHEMA = {
  subscription: { required: ['grossMargin'],
                  oneOf: [['arpaMonthly', 'mrr'], ['churnMonthly', 'lifetimeMonths']],
                  optional: ['arpaMonthly', 'mrr', 'activeCustomers', 'churnMonthly', 'lifetimeMonths'] },
  ecommerce:    { required: ['aov', 'grossMargin', 'ordersPerYear', 'retentionYears'],
                  oneOf: [], optional: [] },
  services:     { required: ['acv', 'grossMargin', 'retentionYears'],
                  oneOf: [], optional: [] }
};
const COMMON = ['model', 'cac', 'adSpend', 'customers', 'paybackTargetMonths', 'segment', 'targetLtvCac'];

function udie(msg, hint) {
  console.error('error: ' + msg + (hint ? '\n       ' + hint : '') +
                '\n\nRun --help for the schema, or --demo for a worked example.');
  process.exit(1);
}

function validate(c) {
  if (c === null || typeof c !== 'object' || Array.isArray(c)) {
    udie('config must be a JSON object.');
  }
  const model = c.model || 'subscription';
  const s = SCHEMA[model];
  if (!s) udie(`unknown model "${model}".`, 'Use: subscription, ecommerce, or services.');

  const allowed = new Set([...COMMON, ...s.required, ...s.optional]);
  const unknown = Object.keys(c).filter(k => !allowed.has(k));
  if (unknown.length) {
    const near = k => [...allowed].find(a => a.toLowerCase().startsWith(k.toLowerCase().slice(0, 3)));
    udie(`unrecognised field(s) for model "${model}": ${unknown.join(', ')}.`,
         unknown.map(k => near(k) ? `did you mean "${near(k)}" instead of "${k}"?` : '')
                .filter(Boolean).join(' ') ||
         `valid fields: ${[...allowed].join(', ')}.`);
  }

  const missing = s.required.filter(k => c[k] === undefined);
  if (missing.length) udie(`missing required field(s) for model "${model}": ${missing.join(', ')}.`);

  for (const group of s.oneOf) {
    if (!group.some(k => c[k] !== undefined)) {
      udie(`model "${model}" needs one of: ${group.join(' or ')}.`);
    }
  }

  const hasCac = c.cac !== undefined;
  const hasDerived = c.adSpend !== undefined && c.customers !== undefined;
  if (!hasCac && !hasDerived) {
    udie('missing CAC.', 'Provide "cac", or "adSpend" + "customers" to derive it.');
  }

  if (c.segment !== undefined) {
    if (model !== 'subscription') udie('"segment" applies to the subscription model only.');
    if (!BESSEMER_PAYBACK[c.segment]) udie(`unknown segment "${c.segment}".`, 'Use: smb, midmarket, or enterprise.');
  }
  for (const [k, v] of Object.entries(c)) {
    if (k === 'model' || k === 'segment') continue;
    if (typeof v !== 'number' || !isFinite(v)) {
      udie(`field "${k}" must be a finite number (got ${JSON.stringify(v)}).`);
    }
    if (v < 0) udie(`field "${k}" cannot be negative (got ${v}).`);
  }

  // The silent-wrong-answer case: percentages passed as proportions.
  // grossMargin below 1% is not a real margin, so 0 < x < 1 is a proportion.
  if (c.grossMargin !== undefined && c.grossMargin > 0 && c.grossMargin < 1) {
    udie(`"grossMargin" looks like a proportion (${c.grossMargin}), but this engine expects a percentage.`,
         `Use ${Math.round(c.grossMargin * 100)} for ${Math.round(c.grossMargin * 100)}%, not ${c.grossMargin}.`);
  }
  // Monthly churn between 0.1% and 1% is common in B2B SaaS, so accept it as a
  // percentage. Below 0.1% a month (a lifetime over 80 years) the value is far
  // more likely a proportion typed by mistake (0.03 meaning 3%).
  if (c.churnMonthly !== undefined && c.churnMonthly > 0 && c.churnMonthly < 0.1) {
    udie(`"churnMonthly" ${c.churnMonthly} would mean ${c.churnMonthly}% a month (a lifetime of ~${Math.round(100 / c.churnMonthly / 12)} years), which looks like a proportion.`,
         `Use ${+(c.churnMonthly * 100).toFixed(2)} for ${+(c.churnMonthly * 100).toFixed(2)}%. If you really mean ${c.churnMonthly}% a month, set "lifetimeMonths": ${Math.round(100 / c.churnMonthly)} instead.`);
  }
  if (c.grossMargin > 100) udie(`"grossMargin" cannot exceed 100 (got ${c.grossMargin}).`);
  // ARPA comes from one place: as given, or as MRR over paying customers.
  if (c.arpaMonthly !== undefined && (c.mrr !== undefined || c.activeCustomers !== undefined)) {
    udie('give "arpaMonthly", or "mrr" + "activeCustomers", not both.');
  }
  if (c.mrr !== undefined && c.activeCustomers === undefined) {
    udie('"mrr" needs "activeCustomers" (paying customers) to work out ARPA.');
  }
  if (c.activeCustomers !== undefined && c.mrr === undefined) {
    udie('"activeCustomers" is only used with "mrr" to work out ARPA.', 'Give "mrr" too, or use "arpaMonthly".');
  }
  if (c.activeCustomers !== undefined && (!Number.isInteger(c.activeCustomers) || c.activeCustomers < 1)) {
    udie(`"activeCustomers" must be a whole number of at least 1 (got ${c.activeCustomers}).`);
  }
  if (c.targetLtvCac !== undefined && c.targetLtvCac < 1) {
    udie(`"targetLtvCac" must be at least 1 (got ${c.targetLtvCac}): below 1:1 every customer loses money.`);
  }
  if (c.churnMonthly !== undefined && c.churnMonthly > 100) {
    udie(`"churnMonthly" cannot exceed 100 (got ${c.churnMonthly}).`);
  }
}
// -----------------------------------------------------------------------------

const arg = process.argv[2] === '--demo' ? undefined : process.argv[2];
if (arg === '--help' || arg === '-h'){ console.log(require('fs').readFileSync(__filename,'utf8').split('*/')[0].replace(/^\/\*/,'')); process.exit(0); }
let cfg;
if (arg){ try { cfg = JSON.parse(arg); } catch(e){ console.error('Invalid JSON. Run --help for the schema.\n'+e.message); process.exit(1);} }
else { cfg = { model:'subscription', arpaMonthly:500, grossMargin:80, churnMonthly:3, cac:3000 }; console.log('(no config, demo: subscription, $500 ARPA, 80% margin, 3% monthly churn, $3,000 CAC)'); }
strictShapes(cfg, shapeRules());
strictLimits(cfg, limitRules());
validate(cfg);
console.log(render(cfg));

// Number limits (AAJ engine audit, Dec 12, 2026). No number in the input may be larger than
// 1,000,000,000,000, or smaller than minus that: past it the arithmetic is not readable. A count
// named in limitRules().whole must be a whole number, and a field in limitRules().caps has its own
// limit. Anything else is refused by name. "list[]" is each item of a list; "*" is each key.
function limitRules() {
  return {};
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

// Strict shapes (AAJ engine audit, Dec 13, 2026). Before the engine reads its input, the input must be
// an object, and every list, object, number and piece of text named in shapeRules() is checked: a list
// is a list, an item in a list is never null, an object is never a list, and text is text. Anything else
// is refused by name, never crashed on or printed as [object Object]. A field left out, null or ""
// keeps its documented meaning: it is read as left out. "list[]" is each item of a list, counted
// from 1 in a refusal; "*" is each key of an object. An engine that reports its own errors passes fail.
function shapeRules() {
  return [
    ['model', 'text'],
    ['segment', 'text']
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
