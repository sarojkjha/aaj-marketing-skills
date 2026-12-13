#!/usr/bin/env node
/*
 * AAJ Referral Program Design: referral economics engine
 * Part of the "referral-program-design" Agent Skill.
 *
 * Runs one period of a referral program as a funnel: customers asked, customers
 * who refer, referrals, referred customers, and prices it: referral CAC, the most
 * you can pay in rewards before referral costs more than the channel it replaces,
 * payback, LTV:CAC, and the k-factor the program adds. Every rate is yours: your
 * measured numbers, or assumptions you mark as assumptions. The engine holds no
 * benchmarks.
 *
 * Usage
 *   node referral-economics.js                 # demo (fictional example inputs)
 *   node referral-economics.js '<json-config>' # your own
 *   node referral-economics.js --help
 *
 * Config (JSON): rates are shares between 0 and 1, money in one currency
 *
 *   {
 *     "period": "quarter",              // label only
 *     "currency": "$",                  // label only (default "$")
 *     "customers": 400,                 // active customers at the start of the period
 *     "shareAsked": 0.30,               // share of them you will ask (promoters past a success moment)
 *     "askedToReferrer": 0.25,          // share of those asked who refer at least once
 *     "referralsPerReferrer": 2,        // referrals (intros, invites accepted) per referrer
 *     "referralToCustomer": 0.10,       // share of referrals who become paying customers
 *     "rewardReferrer": 150,            // your cost of one referrer reward (cash, or the cost of a credit)
 *     "rewardFriend": 150,              // your cost of the new customer's reward (0 = one-sided)
 *     "referrerPaidOn": "customer",     // "customer" (paid when the friend pays) | "referral" (paid per referral)
 *     "fixedCost": 3000,                // program cost in the period: tool, staff time, swag
 *     "ltv": 4800,                      // gross-margin lifetime value of a customer (your figure)
 *     "referredLtv": 4800,              // optional: if you have MEASURED referred customers separately
 *     "otherCac": 1200,                 // fully loaded CAC of the channel referral would replace
 *     "monthlyMargin": 200,             // gross margin per customer per month (for payback)
 *     "monthlySpend": 400,              // optional: what a customer pays per month (to size rewards)
 *     "assumed": ["askedToReferrer", "referralToCustomer"],   // inputs that are guesses, not data
 *     "flags": {                        // optional: switches on the matching compliance pointers
 *       "healthcareProviders": false,   // referrers are healthcare providers (US Anti-Kickback Statute)
 *       "publicPosts": false,           // referrers post about you publicly (FTC Endorsement Guides)
 *       "reviewsInvolved": false,       // any reward sits near a review request (FTC review rule, Google policy)
 *       "patientInfo": false            // stories or quotes could involve patients (HIPAA)
 *     }
 *   }
 *
 * The friend's reward is counted when the friend becomes a customer. Referred
 * customers are expected values, so they can be fractional.
 * Orientation, not legal advice: the pointers name the regulator's own text; check
 * the consequences for your program with counsel.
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

/* aaj:core:begin: the referral economics core. If a browser tool ever embeds
   this engine, copy this block verbatim and guard it byte for byte. */
function die(msg, hint) {
  const e = new Error(msg);
  e.hint = hint;
  e.isInputError = true;
  throw e;
}

const RATE_KEYS = ['shareAsked', 'askedToReferrer', 'referralToCustomer'];
const ASSUMABLE = ['customers', 'shareAsked', 'askedToReferrer', 'referralsPerReferrer', 'referralToCustomer', 'ltv', 'referredLtv', 'otherCac', 'monthlyMargin', 'fixedCost'];

// Compliance pointers, reused from AAJ's post "Referral Programs for Startups"
// (aajconsult.com/blog/referral-programs-for-startups). Pointers, not verdicts.
const POINTERS = {
  always: {
    title: 'Orientation, not legal advice',
    text: 'These pointers name the rules AAJ\'s referral post covers. Check what they mean for your program with counsel before launch.',
    url: 'https://aajconsult.com/blog/referral-programs-for-startups',
  },
  publicPosts: {
    title: 'FTC Endorsement Guides (16 CFR Part 255)',
    text: 'Payment, free or discounted products and prize chances are treated as a "material connection" that must be disclosed when the audience would not expect it. If referrers post publicly to earn a reward, make the disclosure easy.',
    url: 'https://www.ecfr.gov/current/title-16/chapter-I/subchapter-B/part-255',
  },
  reviewsInvolved: {
    title: 'FTC rule on consumer reviews (16 CFR Part 465) and Google Maps content policy',
    text: 'The FTC rule bans incentives for reviews that express a particular sentiment; Google\'s policy prohibits incentives for any review and selective solicitation of positive ones. Keep referral rewards separate from review requests.',
    url: 'https://www.ecfr.gov/current/title-16/chapter-I/subchapter-D/part-465',
    url2: 'https://support.google.com/contributionpolicy/answer/7400114',
  },
  healthcareProviders: {
    title: 'Anti-Kickback Statute (HHS Office of Inspector General)',
    text: 'HHS-OIG describes "remuneration" as anything of value. A credit or discount to a provider for steering business that may be billed to federal health care programs is a plausible risk: have a healthcare lawyer approve any incentive before launch, or run the program with no reward.',
    url: 'https://oig.hhs.gov/compliance/physician-education/fraud-abuse-laws/',
  },
  patientInfo: {
    title: 'HIPAA marketing authorization (45 CFR 164.501, 164.508(a)(3))',
    text: 'Using protected health information for marketing generally needs the patient\'s authorization. The simplest rule: ask for no patient information in referral messages or stories.',
    url: 'https://www.ecfr.gov/current/title-45/subtitle-A/subchapter-C/part-164/subpart-E/section-164.508',
  },
};

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null));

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

function model(cfg) {
  strictNumbers(cfg, [
    ['rewardReferrer', 0, Infinity, 'a number, 0 or more'],
    ['rewardFriend', 0, Infinity, 'a number, 0 or more'],
    ['fixedCost', 0, Infinity, 'a number, 0 or more'],
    ['monthlyMargin', 0, Infinity, 'a number, 0 or more'],
    ['monthlySpend', 0, Infinity, 'a number, 0 or more']
  ], function (m) { die(m); });
  if (!cfg || typeof cfg !== 'object') die('Config must be a JSON object.');
  const need = (k, opts) => {
    const v = num(cfg[k]);
    if (v === null) {
      if (opts && opts.optional) return null;
      die(`Give "${k}" as a number.`, opts && opts.hint);
    }
    if (v < 0) die(`"${k}" cannot be negative.`);
    if (RATE_KEYS.includes(k) && v > 1) die(`"${k}" is a share between 0 and 1, not a percentage.`, `Write ${v}% as ${v / 100}.`);
    return v;
  };

  const customers = need('customers', { hint: 'Active customers at the start of the period.' });
  if (customers <= 0) die('"customers" must be above zero.');
  const shareAsked = need('shareAsked');
  const askedToReferrer = need('askedToReferrer');
  const referralsPerReferrer = need('referralsPerReferrer');
  const referralToCustomer = need('referralToCustomer');
  const rewardReferrer = need('rewardReferrer', { optional: true }) || 0;
  const rewardFriend = need('rewardFriend', { optional: true }) || 0;
  const fixedCost = need('fixedCost', { optional: true });
  const ltv = need('ltv', { hint: 'Gross-margin lifetime value of a customer, from your own data.' });
  const referredLtv = need('referredLtv', { optional: true });
  const otherCac = need('otherCac', { hint: 'Fully loaded CAC of the channel the referred customers would otherwise come from.' });
  const monthlyMargin = need('monthlyMargin', { optional: true });
  const monthlySpend = need('monthlySpend', { optional: true });
  const paidOn = cfg.referrerPaidOn === undefined ? 'customer' : String(cfg.referrerPaidOn).toLowerCase();
  if (!['customer', 'referral'].includes(paidOn)) die('"referrerPaidOn" must be "customer" or "referral".');
  const assumed = (Array.isArray(cfg.assumed) ? cfg.assumed : []).map(String).filter((k) => ASSUMABLE.includes(k));
  const flags = cfg.flags && typeof cfg.flags === 'object' ? cfg.flags : {};

  // ---- the funnel
  const asked = customers * shareAsked;
  const referrers = asked * askedToReferrer;
  const referrals = referrers * referralsPerReferrer;
  const newCustomers = referrals * referralToCustomer;

  // ---- the cost
  const referrerRewards = (paidOn === 'referral' ? referrals : newCustomers) * rewardReferrer;
  const friendRewards = newCustomers * rewardFriend;
  const rewardCost = referrerRewards + friendRewards;
  const fixed = fixedCost === null ? 0 : fixedCost;
  const totalCost = rewardCost + fixed;

  const per = (x) => (newCustomers > 0 ? x / newCustomers : null);
  const referralCac = per(totalCost);
  const rewardPerCustomer = per(rewardCost);
  const fixedPerCustomer = per(fixed);
  const valueLtv = referredLtv === null ? ltv : referredLtv;

  // Break-even: the combined reward per referred customer at which referral CAC equals otherCac.
  const breakEvenRewardPerCustomer = newCustomers > 0 ? otherCac - fixed / newCustomers : null;
  // Holding the friend reward fixed, the most the referrer reward can be.
  let maxReferrerReward = null;
  if (breakEvenRewardPerCustomer !== null) {
    const room = breakEvenRewardPerCustomer - rewardFriend;
    maxReferrerReward = paidOn === 'referral' ? room * referralToCustomer : room;
  }

  const paybackMonths = referralCac !== null && monthlyMargin ? referralCac / monthlyMargin : null;
  const ltvToCac = referralCac ? valueLtv / referralCac : null;
  const savings = referralCac !== null ? (otherCac - referralCac) * newCustomers : null;

  // k contributed by the program: new customers per existing customer per period.
  const k = newCustomers / customers;
  const amplification = k < 1 ? 1 / (1 - k) : null;

  // ---- findings
  const findings = [];
  const add = (level, id, text) => findings.push({ level, id, text });

  if (newCustomers === 0) {
    add('fix', 'no-customers', 'With these rates the program produces no referred customers, so it has no CAC. Check that every rate is above zero.');
  } else {
    if (rewardPerCustomer > otherCac) {
      add('fix', 'reward-above-cac', `Rewards alone cost ${fmt(rewardPerCustomer)} per referred customer, more than the ${fmt(otherCac)} CAC they replace. Shrink the reward or pay it only when the friend pays.`);
    } else if (referralCac > otherCac) {
      add('fix', 'cac-above-other', `Referral CAC (${fmt(referralCac)}) is above the ${fmt(otherCac)} CAC of the channel it replaces. The fixed cost is spread over too few referred customers; widen the ask or cut the fixed cost.`);
    }
    if (referralCac >= valueLtv) {
      add('fix', 'cac-above-ltv', `Referral CAC (${fmt(referralCac)}) is at or above lifetime value (${fmt(valueLtv)}). Every referred customer loses money.`);
    }
  }
  if (paidOn === 'referral' && rewardReferrer > 0) {
    add('improve', 'paid-per-referral', `The referrer is paid per referral, not per customer, so each referred customer carries ${fmt(referralToCustomer > 0 ? rewardReferrer / referralToCustomer : rewardReferrer)} of referrer rewards. Paying when the friend becomes a customer ties cost to outcome.`);
  }
  if (rewardReferrer > 0 && rewardFriend === 0) {
    add('improve', 'one-sided', 'The reward is one-sided. For innovative products, a field experiment and four online experiments found rewarding both sides softened the drop in willingness to refer that a visible referrer reward caused (Dose and others, 2019, doi:10.1007/s11747-019-00635-z).');
  }
  if (monthlySpend !== null && Math.max(rewardReferrer, rewardFriend) > monthlySpend) {
    add('improve', 'reward-large', `A reward (${fmt(Math.max(rewardReferrer, rewardFriend))}) is larger than one month of customer spend (${fmt(monthlySpend)}). In a bank field experiment, larger rewards brought more referred customers but less profitable ones (Wolters, Schulze and Gedenk, 2020, doi:10.1287/mksc.2020.1242). AAJ's post suggests starting at a fraction of one month's spend and testing up only if referrals stay low.`);
  }
  if (shareAsked >= 1) {
    add('improve', 'ask-everyone', 'Every customer is asked. Ask customers who are getting value, at a success moment (promoters, renewals, a milestone reached) not the whole list at once.');
  }
  if (fixedCost === null) {
    add('improve', 'no-fixed-cost', 'No fixed cost given, so referral CAC counts rewards only. Staff time and tooling are real costs; add them as "fixedCost".');
  }
  if (referredLtv === null) {
    add('info', 'ltv-not-split', 'LTV is the same for referred and other customers. Research on a German bank found referred customers worth at least 16% more (Schmitt, Skiera and Van den Bulte, 2011), but that is a bank, not your product: measure your own referred cohort before you count on it.');
  }
  if (k >= 1) {
    add('info', 'k-above-one', `k is ${k.toFixed(2)} per period: on paper each customer brings in more than one. Networks saturate; re-measure before planning on compounding.`);
  }
  if (assumed.length) {
    add('info', 'assumptions', `These inputs are assumptions, not data: ${assumed.join(', ')}. Treat every output as a scenario and replace them with measured rates after the first period.`);
  }

  const pointers = [POINTERS.always];
  ['healthcareProviders', 'publicPosts', 'reviewsInvolved', 'patientInfo'].forEach((f) => { if (flags[f]) pointers.push(POINTERS[f]); });

  const fixes = findings.filter((f) => f.level === 'fix').length;
  const verdict = fixes === 0
    ? { level: 'go', headline: 'The economics work', body: 'Referral costs less per customer than the channel it replaces, at these inputs.' }
    : { level: 'fix', headline: 'Fix the economics first', body: `${fixes} issue${fixes > 1 ? 's' : ''} would make referral more expensive than the alternative.` };

  return {
    period: cfg.period ? String(cfg.period) : 'period',
    funnel: { customers, asked, referrers, referrals, newCustomers },
    cost: { referrerRewards, friendRewards, rewardCost, fixedCost: fixed, totalCost },
    unit: { referralCac, rewardPerCustomer, fixedPerCustomer, otherCac, ltv: valueLtv, ltvToCac, paybackMonths, savings },
    breakEven: { rewardPerCustomer: breakEvenRewardPerCustomer, maxReferrerReward, paidOn },
    loop: { k, amplification },
    assumed, findings, pointers, verdict,
  };
}

function fmt(v) {
  if (v === null || v === undefined || !Number.isFinite(v)) return '-';
  const r = Math.round(v * 100) / 100;
  return (r < 0 ? '-' : '') + Math.abs(r).toLocaleString('en-US', { maximumFractionDigits: 2 });
}
/* aaj:core:end */

/* ─────────────────────────── rendering ─────────────────────────── */

function render(r, cur) {
  const c = cur || '$';
  // Money prints in whole units or with both cents: $1,636.50, never $1,636.5 (AAJ engine audit, Dec 13, 2026).
  const cents = (x) => { const r = Math.round(x * 100) / 100; return Number.isInteger(r) ? r.toLocaleString('en-US') : r.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
  const m = (v) => (v === null || !Number.isFinite(v) ? 'n/a' : (Math.round(v * 100) < 0 ? '-' : '') + c + cents(Math.abs(v)));
  const n1 = (v) => (Math.round(v * 10) / 10).toLocaleString('en-US');
  const L = [];
  L.push('');
  L.push(`AAJ referral economics (one ${r.period})`);
  L.push('-'.repeat(66));
  L.push(`  ${sentenceCase(r.verdict.headline)}: ${r.verdict.body}`);
  L.push('');
  L.push('Funnel');
  L.push(`  ${n1(r.funnel.customers)} customers -> ${n1(r.funnel.asked)} asked -> ${n1(r.funnel.referrers)} refer -> ${n1(r.funnel.referrals)} referrals -> ${n1(r.funnel.newCustomers)} new customers`);
  L.push('');
  L.push('Cost');
  L.push(`  Referrer rewards ${m(r.cost.referrerRewards)} + friend rewards ${m(r.cost.friendRewards)} + fixed ${m(r.cost.fixedCost)} = ${m(r.cost.totalCost)}`);
  L.push('');
  L.push('Per referred customer');
  L.push(`  Referral CAC        ${m(r.unit.referralCac)}   (rewards ${m(r.unit.rewardPerCustomer)}, fixed ${m(r.unit.fixedPerCustomer)})`);
  L.push(`  CAC it replaces     ${m(r.unit.otherCac)}`);
  L.push(`  LTV:CAC             ${r.unit.ltvToCac === null ? 'n/a' : r.unit.ltvToCac.toFixed(1) + 'x'}`);
  L.push(`  Payback             ${r.unit.paybackMonths === null ? 'n/a (give monthlyMargin)' : !(r.unit.paybackMonths <= 1e12) ? 'more than 1,000,000,000,000 months' : (Math.round(r.unit.paybackMonths * 10) / 10).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + ' months'}`);
  L.push(`  Saved vs other CAC  ${m(r.unit.savings)} this ${r.period}`);
  L.push('');
  L.push('Break-even reward');
  if (r.breakEven.rewardPerCustomer != null && Number.isFinite(r.breakEven.rewardPerCustomer)) L.push(`  Combined rewards per referred customer can rise to ${m(r.breakEven.rewardPerCustomer)} before referral costs as much as the channel it replaces.`);
  L.push(`  Holding the friend reward, the referrer reward can be at most ${m(r.breakEven.maxReferrerReward)} per ${r.breakEven.paidOn}.`);
  L.push('');
  L.push('Loop');
  L.push(`  k = ${r.loop.k.toFixed(3)} new customers per existing customer per ${r.period}` + (r.loop.amplification ? `; if referred customers refer at the same rate, each customer you win turns into ${r.loop.amplification.toFixed(3)} customers in total, itself included.` : '.'));
  if (r.findings.length) {
    L.push('');
    L.push('Findings');
    r.findings.filter((f) => f.level === 'fix').forEach((f) => L.push(`  !  ${f.text}`));
    r.findings.filter((f) => f.level === 'improve').forEach((f) => L.push(`  -  ${f.text}`));
    r.findings.filter((f) => f.level === 'info').forEach((f) => L.push(`  i  ${f.text}`));
  }
  L.push('');
  L.push('Rules to check (pointers, not verdicts)');
  r.pointers.forEach((p) => L.push(`  * ${p.title}: ${p.text}\n      ${p.url}${p.url2 ? '\n      ' + p.url2 : ''}`));
  return L.join('\n');
}

/* ─────────────────────────── cli ─────────────────────────── */

// Fictional example inputs for an invented B2B SaaS company. Not benchmarks.
const DEMO = {
  period: 'quarter', currency: '$',
  customers: 400, shareAsked: 0.30, askedToReferrer: 0.25, referralsPerReferrer: 2, referralToCustomer: 0.10,
  rewardReferrer: 150, rewardFriend: 150, referrerPaidOn: 'customer', fixedCost: 3000,
  ltv: 4800, otherCac: 1200, monthlyMargin: 200, monthlySpend: 400,
  assumed: ['askedToReferrer', 'referralToCustomer'],
  flags: { publicPosts: true },
};

function main() {
  const arg = process.argv[2] === '--demo' ? undefined : process.argv[2];
  if (arg === '--help' || arg === '-h') {
    console.log(require('fs').readFileSync(__filename, 'utf8').split('*/')[0].replace(/^#![^\n]*\n/, '').replace(/^\/\*/, ''));
    process.exit(0);
  }
  let cfg;
  if (arg) {
    try { cfg = JSON.parse(arg); }
    catch (e) { console.error('error: Invalid JSON. Run --help for the schema.\n       ' + e.message); process.exit(1); }
    strictShapes(cfg, shapeRules());
    strictLimits(cfg, limitRules());
    // A currency label with a digit in it would run into every figure: "12" makes 300 read as 12300 (AAJ engine audit, Dec 13, 2026).
    if (typeof cfg.currency === 'string' && /\d/.test(cfg.currency)) { console.error('error: "currency" is a label such as "$" or "EUR", with no digits (got ' + JSON.stringify(cfg.currency) + ').'); process.exit(1); }
  } else {
    cfg = DEMO;
    console.log('(no config, so a demo: a fictional B2B SaaS company; every rate is an example input, not a benchmark)');
  }
  try {
    console.log(render(model(cfg), cfg.currency));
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
    ['currency', 'text'],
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

// Number limits (AAJ engine audit, Dec 11, 2026). No number in the input may be larger than
// 1,000,000,000,000, or smaller than minus that: past it the arithmetic is not readable. A count
// named in limitRules().whole must be a whole number, and a field in limitRules().caps has its own
// limit. Anything else is refused by name. "list[]" is each item of a list; "*" is each key.
function limitRules() {
  return { whole: ['customers'] };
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

module.exports = { model, POINTERS };
