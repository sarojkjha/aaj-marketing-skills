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
 * The channel scorecard (optional): which channels to trust, test or cut. Add to the config
 *   { "maxCac": 4500,           // the most one new customer may cost you
 *     "answers": 30,            // "how did you hear about us" answers that named a source (with "named")
 *     "channels": [             // up to 20, the same period as the report
 *       { "name": "Google Ads", "spend": 45000,
 *         "credited": 15,       // customers analytics credits to it (split credit is fine)
 *         "named": 8,           // answers that name it
 *         "test": { "incremental": 6, "low": -1, "high": 13, "spend": 20000 },  // a holdout or geo test: extra
 *                               // customers, the two ends of its interval, and what the test spent
 *         "audience": { "people": 60000, "days": 90, "leads": 1200, "maxCostPerLead": 150 } } ] }
 *                               // sizes the next holdout, on leads or on "customers"
 * Everything but name and spend is optional. The rules are stated at the scorecard's functions below.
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
  var known = FIELDS.concat(allowPrior ? ['prior', 'maxCac', 'answers', 'channels'] : []);
  var unknown = Object.keys(c).filter(function(k){ return known.indexOf(k) < 0; });
  if (unknown.length) errs.push(where + 'Unrecognised field' + (unknown.length > 1 ? 's' : '') + ': ' + unknown.map(function(k){ return '"' + k + '"'; }).join(', ') + '. Expected: ' + known.join(', ') + '.');
  FIELDS.slice(1).forEach(function(k){
    if (c[k] != null && (typeof c[k] !== 'number' || !isFinite(c[k]) || c[k] < 0)) errs.push(where + '"' + k + '" must be a number, 0 or more.');
  });
  if (!FIELDS.slice(1).some(function(k){ return typeof c[k] === 'number'; }) && !(allowPrior && c.channels != null)) errs.push(where + 'Give at least one number, such as spend, leads or newRevenue.');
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
  return errs.concat(scorecardProblems(c));
}

/* aaj:scorecard:begin - the channel scorecard. Pure functions, no DOM; aajconsult.com runs this block unchanged. */
// The channel scorecard (1.1.0, Dec 2026). For each channel it sets what the channel costs per customer
// beside the most a customer may cost ("maxCac"), read up to three ways:
//   analytics        spend / the customers analytics credits to the channel;
//   customers say    spend / (wins x the share of "how did you hear about us" answers that name it);
//   a test           the test's spend / the extra customers a holdout or geo test found, with its interval.
// The first two rest on a few customers, so each carries a 90% range: for analytics the exact Poisson limits
// on the count (the rule AAJ's Channel Test Budget Calculator uses on leads), for the answers the Wilson
// score range on the share (the rule AAJ's Self-Reported Attribution Coder shows). A test keeps the
// interval it was read with. A reading is "under" when its whole range costs less than the most a customer may cost,
// "over" when its whole range costs more, and "unclear" when the range crosses the line.
//
// The verdict is AAJ's rule, in this order:
//   with a test      the test decides alone. Under: trust it. Over: cut it. Unclear: test it again.
//   without one      analytics and customers must agree. Both under: trust it for now. Both over: cut it.
//                    Anything else, or only one of the two: test it. One reading never decides.
//   no spend         nothing to judge; the readings are shown.
// Sizing the next test. An untested channel pays its way at spend / maxCac extra customers; with an
// "audience" the holdout that can see that many is sized as AAJ's Holdout Test Planner sizes one (two
// proportions, 95% two-sided, 80% power, half held out). The held-out half goes without the channel, so its
// rate is today's less those extra customers, and the lift is the extra over what is left. After an unclear test, the next one must be
// about (h / d) squared times as big, where d is how far the extra customers sit from the break-even and
// h is the interval's reach on that side: a rate's interval narrows with the square root of its size.
var SC_MAX_CHANNELS = 20, SC_NAME_MAX = 40, SC_MAX_COUNT = 1000000, SC_TAIL = 0.05;
var SC_Z_ALPHA = 1.9600, SC_Z_POWER = 0.8416, SC_MAX_DAYS = 3650, SC_MAX_TIMES = 20, SC_MIN_LIFT = 0.00001, SC_MAX_PEOPLE = 1000000000, SC_MAX_PERIOD = 1000;
var SC_CHANNEL_FIELDS = ['name', 'spend', 'credited', 'named', 'test', 'audience'];
var SC_TEST_FIELDS = ['incremental', 'low', 'high', 'spend'];
var SC_AUDIENCE_FIELDS = ['people', 'days', 'customers', 'leads', 'maxCostPerLead'];
var SC_LABELS = { trust: 'Trust it', 'trust-for-now': 'Trust it for now', test: 'Test it', retest: 'Test it again', cut: 'Cut it', 'no-spend': 'No spend to judge' };

function scNum(v) { return typeof v === 'number' && isFinite(v); }
function scLogGamma(x) {
  var c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059,
    12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - scLogGamma(1 - x);
  x -= 1;
  var a = c[0], t = x + 7.5, i;
  for (i = 1; i < 9; i++) a += c[i] / (x + i);
  return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a);
}
// Regularized upper incomplete gamma Q(a, x): series below a + 1, continued fraction above (Numerical Recipes 6.2).
function scGammaQ(a, x) {
  if (x <= 0) return 1;
  var gln = scLogGamma(a), i;
  if (x < a + 1) {
    var ap = a, sum = 1 / a, del = sum;
    for (i = 0; i < 100000; i++) { ap += 1; del *= x / ap; sum += del; if (Math.abs(del) < Math.abs(sum) * 1e-15) break; }
    return Math.max(0, 1 - sum * Math.exp(-x + a * Math.log(x) - gln));
  }
  var b = x + 1 - a, c = 1 / 1e-300, d = 1 / b, h = d, an, del2;
  for (i = 1; i < 100000; i++) {
    an = -i * (i - a); b += 2;
    d = an * d + b; if (Math.abs(d) < 1e-300) d = 1e-300;
    c = b + an / c; if (Math.abs(c) < 1e-300) c = 1e-300;
    d = 1 / d; del2 = d * c; h *= del2; if (Math.abs(del2 - 1) < 1e-15) break;
  }
  return Math.min(1, Math.exp(-x + a * Math.log(x) - gln) * h);
}
// The exact 90% range on a count: the means at which seeing this many or fewer, or this many or more, has
// probability 5%. Credit split between channels need not be whole, and the same limits cover it.
function scRange(x) {
  var lo = 0, hi = x + 10 + 10 * Math.sqrt(x + 1), i, mid, low = 0;
  while (scGammaQ(x + 1, hi) > SC_TAIL) hi *= 2;
  for (i = 0; i < 100; i++) { mid = (lo + hi) / 2; if (scGammaQ(x + 1, mid) > SC_TAIL) lo = mid; else hi = mid; }
  var high = (lo + hi) / 2;
  if (x > 0) {
    lo = 0; hi = x;
    for (i = 0; i < 100; i++) { mid = (lo + hi) / 2; if (1 - scGammaQ(x, mid) < SC_TAIL) lo = mid; else hi = mid; }
    low = (lo + hi) / 2;
  }
  return { low: low < 1e-9 ? 0 : low, high: high };
}
// The Wilson score range on a share, 90%.
function scWilson(k, n) {
  var z = 1.645, p = k / n, d = 1 + z * z / n, m = p + z * z / (2 * n), h = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n));
  return { low: k > 0 ? Math.max(0, (m - h) / d) : 0, high: k < n ? Math.min(1, (m + h) / d) : 1 };
}
function scSig(x, n) {
  if (!(x > 0)) return '0';
  var d = Math.max(0, Math.min(12, n - 1 - Math.floor(Math.log(x) / Math.LN10))), t = x.toFixed(d);
  return d > 0 ? t.replace(/\.?0+$/, '') : t;
}
function scMoney(n) {
  if (n > 0 && n < 0.01) return 'under $0.01';
  return '$' + (n < 100 && Math.round(n * 100) % 100 ? n.toFixed(2) : Math.round(n).toLocaleString('en-US'));
}
function scCount(n) { return n > 0 && n < 0.05 ? 'under 0.1' : ((Math.abs(n) >= 100 ? Math.round(n) : Math.round(n * 10) / 10) || 0).toLocaleString('en-US'); }
function scPeople(n) { return scCount(n) + (scCount(n) === '1' ? ' customer' : ' customers'); }
function scPct(p) { var v = p * 100; return (v > 0 && v < 0.1 ? 'under 0.1' : (Math.round(v * 10) / 10).toLocaleString('en-US')) + '%'; }

// Everything wrong with the scorecard's fields, in words; [] when they can be read.
function scorecardProblems(c) {
  var errs = [];
  if (c.channels == null) {
    if (c.maxCac != null) errs.push('"maxCac" is for the channel scorecard: give "channels" with it.');
    if (c.answers != null) errs.push('"answers" is for the channel scorecard: give "channels" with it.');
    return errs;
  }
  if (!Array.isArray(c.channels) || !c.channels.length) return ['"channels" must be a list with at least one channel, such as [{"name": "Google Ads", "spend": 45000, "credited": 15}].'];
  if (c.channels.length > SC_MAX_CHANNELS) errs.push('"channels" can hold up to ' + SC_MAX_CHANNELS + ' (got ' + c.channels.length + '). Group the small ones.');
  if (!scNum(c.maxCac) || c.maxCac <= 0) errs.push('The channel scorecard needs "maxCac", the most one new customer may cost you, a number above 0. AAJ\'s Unit Economics Calculator works it out from your margin and churn.');
  if (c.answers != null && (!scNum(c.answers) || c.answers < 1 || c.answers > SC_MAX_COUNT || Math.floor(c.answers) !== c.answers)) errs.push('"answers" must be a whole number from 1 to 1,000,000: how many "how did you hear about us" answers named a source.');
  var seen = {}, spendSum = 0, allSpend = true, anyNamed = false;
  c.channels.forEach(function (ch, i) {
    var at = 'channels[' + (i + 1) + ']';
    if (!ch || typeof ch !== 'object' || Array.isArray(ch)) { errs.push(at + ' must be an object.'); allSpend = false; return; }
    var nm = typeof ch.name === 'string' ? ch.name.replace(/\s+/g, ' ').trim() : '';
    if (!nm || nm.length > SC_NAME_MAX) errs.push(at + ' needs a "name" of 1 to ' + SC_NAME_MAX + ' characters.');
    else { at = nm; if (seen[nm.toLowerCase()]) errs.push('"' + nm + '" is given twice. Add its rows together.'); seen[nm.toLowerCase()] = true; }
    var unknown = Object.keys(ch).filter(function (k) { return SC_CHANNEL_FIELDS.indexOf(k) < 0; });
    if (unknown.length) errs.push(at + ': unrecognised field ' + unknown.map(function (k) { return '"' + k + '"'; }).join(', ') + '. Expected: ' + SC_CHANNEL_FIELDS.join(', ') + '.');
    if (!scNum(ch.spend) || ch.spend < 0) { errs.push(at + ': "spend" must be a number, 0 or more, for the same period as the report.'); allSpend = false; } else spendSum += ch.spend;
    if (ch.credited != null) {
      if (!scNum(ch.credited) || ch.credited < 0 || ch.credited > SC_MAX_COUNT) errs.push(at + ': "credited" must be a number from 0 to 1,000,000: the customers analytics credits to it.');
      else if (scNum(c.wins) && ch.credited > c.wins) errs.push(at + ': "credited" (' + ch.credited + ') is more than the wins in the period (' + c.wins + ').');
    }
    if (ch.named != null) {
      anyNamed = true;
      if (!scNum(ch.named) || ch.named < 0 || Math.floor(ch.named) !== ch.named) errs.push(at + ': "named" must be a whole number, 0 or more: the answers that name it.');
      else if (scNum(c.answers) && ch.named > c.answers) errs.push(at + ': "named" (' + ch.named + ') is more than "answers" (' + c.answers + ').');
    }
    var t = ch.test;
    if (t != null) {
      if (typeof t !== 'object' || Array.isArray(t)) errs.push(at + ': "test" must be an object such as {"incremental": 9, "low": 5, "high": 13, "spend": 20000}.');
      else {
        var tu = Object.keys(t).filter(function (k) { return SC_TEST_FIELDS.indexOf(k) < 0; });
        if (tu.length) errs.push(at + ', test: unrecognised field ' + tu.map(function (k) { return '"' + k + '"'; }).join(', ') + '. Expected: ' + SC_TEST_FIELDS.join(', ') + '.');
        if (!SC_TEST_FIELDS.every(function (k) { return scNum(t[k]); })) errs.push(at + ', test: give "incremental", "low", "high" and "spend" as numbers: the extra customers the test found, the two ends of its interval, and what it spent.');
        else {
          if (!(t.low <= t.incremental && t.incremental <= t.high)) errs.push(at + ', test: "incremental" (' + t.incremental + ') must sit between "low" (' + t.low + ') and "high" (' + t.high + ').');
          if (t.spend <= 0) errs.push(at + ', test: "spend" must be above 0.');
        }
      }
    }
    var a = ch.audience;
    if (a != null) {
      if (typeof a !== 'object' || Array.isArray(a)) errs.push(at + ': "audience" must be an object such as {"people": 60000, "days": 90, "leads": 1200, "maxCostPerLead": 150}.');
      else {
        var au = Object.keys(a).filter(function (k) { return SC_AUDIENCE_FIELDS.indexOf(k) < 0; });
        if (au.length) errs.push(at + ', audience: unrecognised field ' + au.map(function (k) { return '"' + k + '"'; }).join(', ') + '. Expected: ' + SC_AUDIENCE_FIELDS.join(', ') + '.');
        var wholeOf = function (k) { return scNum(a[k]) && a[k] >= 1 && Math.floor(a[k]) === a[k]; };
        if (!wholeOf('people') || !wholeOf('days')) errs.push(at + ', audience: give "people" (how many the channel can reach in the period) and "days" (how long the period is), each a whole number of 1 or more.');
        else if (a.people > SC_MAX_PEOPLE || a.days > SC_MAX_PERIOD) errs.push(at + ', audience: "people" can be up to 1,000,000,000 and "days" up to 1,000.');
        var hasC = a.customers != null, hasL = a.leads != null;
        if (hasC === hasL) errs.push(at + ', audience: give "customers" or "leads", one of the two: how many of those people became one.');
        else {
          var k = hasC ? 'customers' : 'leads';
          if (!wholeOf(k)) errs.push(at + ', audience: "' + k + '" must be a whole number of 1 or more.');
          else if (wholeOf('people') && a[k] >= a.people) errs.push(at + ', audience: "' + k + '" (' + a[k] + ') must be fewer than "people" (' + a.people + ').');
        }
        if (hasL && (!scNum(a.maxCostPerLead) || a.maxCostPerLead <= 0)) errs.push(at + ', audience: with "leads", give "maxCostPerLead", the most one lead may cost, above 0.');
        if (!hasL && a.maxCostPerLead != null) errs.push(at + ', audience: "maxCostPerLead" goes with "leads".');
      }
    }
  });
  if (anyNamed && c.answers == null) errs.push('A channel has "named" answers, so give "answers": how many answers named a source in all.');
  if (anyNamed && !(scNum(c.wins) && c.wins > 0)) errs.push('A channel has "named" answers, so give "wins", the customers won in the period: the answers\' shares are read against them.');
  if (allSpend && scNum(c.spend) && spendSum > c.spend * (1 + 1e-9)) errs.push('The channels\' spend adds up to ' + scMoney(spendSum) + ', more than the period\'s spend of ' + scMoney(c.spend) + '.');
  return errs;
}

// One reading: the customers it stands for, their range, and the cost of each against the line.
function scRead(kind, spend, customers, low, high, line) {
  var best = high > 0 ? spend / high : null, worst = low > 0 ? spend / low : null;
  var standing = best === null || best > line ? 'over' : worst !== null && worst <= line ? 'under' : 'unclear';
  return { kind: kind, customers: customers, low: low, high: high, cost: customers > 0 ? spend / customers : null, costLow: best, costHigh: worst, standing: standing };
}
// "$3,000 each (90% range $1,948 to $4,866)"
function scCostText(r, rangeName) {
  if (r.costLow === null) return 'no extra customer even at the top of its range';
  var head = r.cost === null ? 'no cost each to work out' : scMoney(r.cost) + ' each';
  var tail = r.costHigh === null ? scMoney(r.costLow) + ' or more' : scMoney(r.costLow) + ' to ' + scMoney(r.costHigh);
  return head + ' (' + rangeName + ' ' + tail + ')';
}
function scHoldout(baselinePct, liftPct, daily) {
  var p1 = baselinePct / 100, p2 = p1 * (1 + liftPct / 100);
  if (!(p2 < 1) || !(p2 > p1)) return null;
  var n = Math.ceil(Math.pow(SC_Z_ALPHA + SC_Z_POWER, 2) * (p1 * (1 - p1) + p2 * (1 - p2)) / Math.pow(p2 - p1, 2));
  return { perGroup: n, days: Math.ceil(n / (daily * 0.5)) };
}
function scNextTest(ch, line, verdict) {
  var be = ch.spend / line, out = { breakEven: be, times: null, holdout: null, handoff: null, text: '' };
  if (verdict === 'retest') {
    var t = ch.test, need = t.spend / line, d = t.incremental - need, h = d > 0 ? t.incremental - t.low : t.high - t.incremental;
    var times = d === 0 ? Infinity : Math.max(1, Math.pow(h / d, 2));
    out.breakEven = need;
    if (times > SC_MAX_TIMES) {
      out.text = 'The test found ' + scPeople(t.incremental) + ' for ' + scMoney(t.spend) + ' and needed ' + scCount(need) + ' to pay its way: too close for a bigger test to settle at a sensible size. Judge it on whether you can lower its cost.';
      return out;
    }
    out.times = times;
    out.text = 'The test needed ' + scPeople(need) + ' to pay its way and found ' + scCount(t.incremental) + ', with a range on both sides of that. Run one about ' + scSig(times, 2) + ' times as big, in spend and in people: if it finds the same rate, it settles this.';
    return out;
  }
  var a = ch.audience;
  var pays = function (n, what) { return 'It pays its way at ' + scCount(n) + ' ' + what + (scCount(n) === '1' ? '' : 's') + ' a period that would not have come anyway.'; };
  if (!a) { out.text = pays(be, 'customer') + ' Give its audience to size the holdout, or plan it in the Holdout Test Planner.'; return out; }
  var step = a.leads != null ? 'leads' : 'customers', one = step.slice(0, -1), base = a[step], extra = ch.spend / (a.leads != null ? a.maxCostPerLead : line);
  if (extra >= base) {
    out.text = pays(extra, one) + ' This audience gave ' + scCount(base) + ' in all, so even if every one came from the channel it would not pay. If that is everyone it reaches, cut it or lower its cost.';
    return out;
  }
  var hand = { baseline: scSig((base - extra) / a.people * 100, 4), mde: scSig(extra / (base - extra) * 100, 3), daily: scSig(a.people / a.days, 6), split: '50', alpha: '0.05', power: '0.80' };
  var plan = scHoldout(Number(hand.baseline), Number(hand.mde), Number(hand.daily));
  if (!plan || extra / (base - extra) < SC_MIN_LIFT) { out.text = pays(extra, one) + ' The lift is too small for a holdout on this audience to see.'; return out; }
  var tooLong = plan.days > SC_MAX_DAYS, weeks = Math.ceil(plan.days / 7);
  if (!tooLong) out.handoff = hand;
  out.holdout = { step: step, extra: extra, lift: extra / (base - extra), perGroup: plan.perGroup, days: plan.days, weeks: weeks };
  out.text = pays(extra, one) + ' Hold out half its audience: seeing a ' + hand.mde + '% lift in ' + step + ' takes ' + plan.perGroup.toLocaleString('en-US') + ' people in each half, ' +
    (tooLong ? 'more than ten years at this pace. ' + (step === 'customers' ? 'Test on leads instead: they come in larger numbers.' : 'Test one region or segment the spend is concentrated on.')
      : 'about ' + weeks.toLocaleString('en-US') + (weeks === 1 ? ' week.' : ' weeks.') + (plan.days > a.days && step === 'customers' ? ' A test on leads would be quicker.' : ''));
  return out;
}
function scJoin(list) { return list.length < 2 ? list.join('') : list.slice(0, -1).join(', ') + ' and ' + list[list.length - 1]; }
// The scorecard for a config scorecardProblems() passed. Null when it holds no channels.
function scorecard(c) {
  if (c.channels == null) return null;
  var line = c.maxCac, notes = [];
  var rows = c.channels.map(function (ch, i) {
    var name = ch.name.replace(/\s+/g, ' ').trim(), reads = [], r;
    var out = { name: name, order: i, spend: ch.spend, credited: ch.credited == null ? null : ch.credited, named: ch.named == null ? null : ch.named, namedShare: null, analytics: null, customersSay: null, test: null, verdict: null, label: null, why: '', next: null };
    if (ch.credited != null) { r = scRange(ch.credited); out.analytics = scRead('analytics', ch.spend, ch.credited, r.low, r.high, line); reads.push(out.analytics); }
    if (ch.named != null) {
      r = scWilson(ch.named, c.answers);
      out.namedShare = ch.named / c.answers;
      out.customersSay = scRead('customers', ch.spend, out.namedShare * c.wins, r.low * c.wins, r.high * c.wins, line); reads.push(out.customersSay);
    }
    if (ch.test) { out.test = scRead('test', ch.test.spend, ch.test.incremental, ch.test.low, ch.test.high, line); out.test.spend = ch.test.spend; }
    var max = scMoney(line), S = { under: 'costs less than ' + max + ' a customer across its whole range', over: 'costs more than ' + max + ' a customer across its whole range', unclear: 'could be on either side of ' + max + ' a customer' };
    if (!(ch.spend > 0) && !out.test) {
      out.verdict = 'no-spend';
      out.why = 'Nothing was spent on it, so there is no cost to judge.';
      reads.forEach(function (x) { x.cost = x.costLow = x.costHigh = null; x.standing = null; });
    } else if (out.test) {
      out.verdict = out.test.standing === 'under' ? 'trust' : out.test.standing === 'over' ? 'cut' : 'retest';
      out.why = out.test.costLow === null ? 'The test decides: it found no extra customers, even at the top of its range.'
        : out.verdict === 'retest' ? 'The test comes first and does not settle it: the channel ' + S.unclear + '.' : 'The test decides: it ' + S[out.test.standing] + '.';
      if (out.verdict !== 'retest') {
        var differ = reads.filter(function (x) { return x.standing !== out.test.standing; });
        if (differ.length === 2 && differ[0].standing === differ[1].standing) {
          out.why += differ[0].standing === 'unclear' ? ' Neither analytics nor customers\' answers could have told you.' : ' Analytics and customers\' answers both said otherwise.';
        } else differ.forEach(function (x) {
          out.why += (x.kind === 'analytics' ? ' Analytics alone ' : ' Customers\' answers alone ') + (x.standing === 'unclear' ? 'could not have told you.' : 'would have said otherwise.');
        });
      }
    } else if (reads.length === 2 && reads[0].standing === reads[1].standing && reads[0].standing !== 'unclear') {
      out.verdict = reads[0].standing === 'under' ? 'trust-for-now' : 'cut';
      out.why = 'Analytics and customers agree: it ' + S[reads[0].standing] + '.' + (out.verdict === 'cut' ? '' : ' No test has checked it, and both readings can credit a channel for customers who would have come anyway.');
    } else {
      out.verdict = 'test';
      if (!reads.length) out.why = 'Nothing reads it yet: give the customers analytics credits, or the answers that name it.';
      else if (reads.length === 1) out.why = 'Only ' + (reads[0].kind === 'analytics' ? 'analytics' : 'customers\' answers') + ' read it, and one reading does not decide. It ' + S[reads[0].standing] + '.';
      else if (reads[0].standing === reads[1].standing) out.why = 'Neither reading settles it: each ' + S.unclear + '.';
      else out.why = 'The two readings differ. In analytics it ' + S[reads[0].standing] + '; from customers\' answers it ' + S[reads[1].standing] + '.';
    }
    out.label = SC_LABELS[out.verdict];
    if (out.verdict === 'test' || out.verdict === 'retest') out.next = scNextTest(ch, line, out.verdict);
    return out;
  });
  // The order to act in: money to stop first, then the tests, the most spend first; then what to keep.
  var RANK = { cut: 0, test: 1, retest: 1, trust: 2, 'trust-for-now': 2, 'no-spend': 3 };
  rows.sort(function (a, b) { return RANK[a.verdict] - RANK[b.verdict] || b.spend - a.spend || a.order - b.order; });
  rows.forEach(function (r, i) { r.n = i + 1; delete r.order; });
  var sum = function (vs) { return rows.filter(function (r) { return vs.indexOf(r.verdict) >= 0; }).reduce(function (t, r) { return t + r.spend; }, 0); };
  var money = { total: sum(Object.keys(RANK)), trust: sum(['trust', 'trust-for-now']), test: sum(['test', 'retest']), cut: sum(['cut']), outside: scNum(c.spend) ? Math.max(0, c.spend - sum(Object.keys(RANK))) : null };
  var credited = rows.reduce(function (t, r) { return t + (r.credited || 0); }, 0);
  if (scNum(c.wins) && credited > c.wins + 1e-9) notes.push('Analytics credits ' + scPeople(credited) + ' in all and you won ' + scCount(c.wins) + ', so some are counted in more than one channel and its costs look lower than they are.');
  if (money.outside !== null && money.outside >= 0.5) notes.push(scMoney(money.outside) + ' of the period\'s spend is not in any channel here.');
  if (rows.some(function (r) { return r.named != null; })) notes.push('Customers\' answers are read as if everyone who won answered alike' + (c.answers < 30 ? ', and only ' + c.answers + ' answers name a source, so read them as a direction' : '') + '. An answer that names two channels counts for both.');
  var parts = [];
  if (money.cut > 0) parts.push('cut ' + scMoney(money.cut));
  if (money.test > 0) parts.push('test ' + scMoney(money.test));
  if (money.trust > 0) parts.push('trust ' + scMoney(money.trust));
  var headline = money.total > 0 ? 'Of ' + scMoney(money.total) + ' in these channels: ' + scJoin(parts) + '.' : 'No spend to judge in these channels.';
  return { maxCac: line, answers: c.answers == null ? null : c.answers, headline: headline, money: money, channels: rows, notes: notes };
}
// The scorecard as text: one block a channel, in the order to act.
function scLines(sc) {
  var L = ['', 'Channel scorecard (a customer may cost up to ' + scMoney(sc.maxCac) + ')', '-'.repeat(56), sc.headline + ' Verdicts are AAJ\'s rule: a test outranks the other readings, and one reading never decides.'];
  sc.channels.forEach(function(r){
    L.push('');
    L.push(r.n + '. ' + r.name + ': ' + r.label + '.' + (r.spend > 0 ? ' ' + scMoney(r.spend) + ' spent.' : r.test ? ' No spend this period.' : ''));
    if (r.analytics) L.push('   Analytics       ' + scPeople(r.credited) + (r.analytics.standing ? ', ' + scCostText(r.analytics, '90% range') : ''));
    if (r.customersSay) L.push('   Customers say   ' + r.named + ' of ' + sc.answers + ' answers (' + scPct(r.namedShare) + '), about ' + scPeople(r.customersSay.customers) + (r.customersSay.standing ? ', ' + scCostText(r.customersSay, '90% range') : ''));
    if (r.test) L.push('   Test            ' + scCount(r.test.customers) + ' extra (' + scCount(r.test.low) + ' to ' + scCount(r.test.high) + ') for ' + scMoney(r.test.spend) + ', ' + scCostText(r.test, 'range'));
    L.push('   Why             ' + r.why);
    if (r.next) L.push('   Next test       ' + r.next.text);
  });
  if (sc.notes.length){ L.push(''); sc.notes.forEach(function(n){ L.push('\u2022 ' + n); }); }
  return L;
}
/* aaj:scorecard:end */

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
  var sc = scorecard(c);
  if (sc) scLines(sc).forEach(function(l){ out.push(l); });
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
    deltasVsPrior: d,
    channelScorecard: sc || undefined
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

module.exports = { compute, deltas, verdict, scorecard, scorecardProblems };

// Strict shapes (AAJ engine audit, Dec 11, 2026). Before the engine reads its input, the input must be
// an object, and every list, object, number and piece of text named in shapeRules() is checked: a list
// is a list, an item in a list is never null, an object is never a list, and text is text. Anything else
// is refused by name, never crashed on or printed as [object Object]. A field left out, null or ""
// keeps its documented meaning: it is read as left out. "list[]" is each item of a list, counted
// from 1 in a refusal; "*" is each key of an object. An engine that reports its own errors passes fail.
function shapeRules() {
  return [
    ['period', 'text'],
    ['channels', 'list'],
    ['channels[]', 'object'],
    ['channels[].name', 'text'],
    ['channels[].spend', 'number'],
    ['channels[].credited', 'number'],
    ['channels[].named', 'number'],
    ['channels[].test', 'object'],
    ['channels[].audience', 'object'],
    ['maxCac', 'number'],
    ['answers', 'number']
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
