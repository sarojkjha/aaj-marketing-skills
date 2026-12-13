#!/usr/bin/env node
/*
 * AAJ Case Study & Proof: engine
 * Part of the "case-study-and-proof" Agent Skill.
 *
 * Two checks, both from the AAJ position that proof you cannot publish is not
 * proof, and a number you cannot defend is worse than no number:
 *
 *   scoreProof(study)        does this case study convince a sceptic?
 *   checkPermission(consent) may you actually publish it, and in what form?
 *
 * Usage
 *   node proof-check.js                    # demo (both checks)
 *   node proof-check.js '<json-config>'    # your own
 *   node proof-check.js --help
 *
 * Config (JSON), one or both keys:
 *
 *   { "study": {
 *       "customer":     "Customer A (logistics)" | null,
 *       "descriptor":   "a 40-person freight broker in the Midwest",
 *       "problem":      "quotes took three days, so buyers went elsewhere",
 *       "beforeValue":  72, "afterValue": 4, "metric": "hours to quote",
 *       "periodMonths": 6,
 *       "otherChanges": ["hired two ops staff", "changed pricing"],
 *       "quote":        { "text": "...", "name": "Dana Ruiz", "role": "COO" },
 *       "verifiable":   "reference-call" | "public" | "none"
 *   } }
 *
 *   { "consent": {
 *       "written":    true,
 *       "approver":   { "name": "Dana Ruiz", "role": "COO" },
 *       "dated":      "2026-03-04",
 *       "covers":     ["name", "logo", "numbers", "quote"],
 *       "reviewMonths": 12,
 *       "uses":       ["name", "numbers", "quote"]
 *   } }
 *
 * `uses` is what the asset actually does. Anything used but not covered is a
 * blocker, not a warning.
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

function die(msg, hint) {
  console.error('error: ' + msg);
  if (hint) console.error('       ' + hint);
  console.error('\nRun --help for the schema, or --demo for a worked example.');
  process.exit(1);
}

/* ─────────────────────────── proof scoring ─────────────────────────── */

// Weights follow what a sceptical buyer actually checks. The two heaviest are
// the ones most case studies skip: a baseline, and what else was changing.
const FACTORS = [
  { id: 'identified', pts: 15, name: 'The customer is identifiable',
    why: 'An unnamed customer with no descriptor reads as invented. If you cannot name them, a specific descriptor (sector, size, region) carries most of the weight.' },
  { id: 'before', pts: 15, name: 'A baseline number',
    why: 'Without a before, the after is a number with nothing to compare it to. This is the most common missing piece.' },
  { id: 'after', pts: 15, name: 'An after number on the same definition',
    why: 'Changing how the metric is defined between before and after is how honest teams accidentally mislead.' },
  { id: 'confounders', pts: 15, name: 'What else changed is disclosed',
    why: 'Buyers assume you were not the only variable, because you never are. Naming the others is what makes the claim survive scrutiny.' },
  { id: 'problem', pts: 10, name: 'The problem is specific',
    why: 'A generic problem produces a generic case study that any competitor could have written.' },
  { id: 'period', pts: 10, name: 'A timeframe',
    why: 'A result with no period cannot be judged. Six weeks and six quarters are different claims.' },
  { id: 'quote', pts: 10, name: 'A quote attributed to a named person and role',
    why: 'An anonymous quote adds nothing a sentence of your own prose would not.' },
  { id: 'verifiable', pts: 10, name: 'Independently checkable',
    why: 'A reference call or a public source turns a claim into evidence.' },
];

const num = (v) => (typeof v === 'number' && isFinite(v) ? v : null);

function scoreProof(study) {
  if (!study || typeof study !== 'object') die('"study" must be an object.');

  const before = num(study.beforeValue);
  const after = num(study.afterValue);
  const has = {
    identified: !!(study.customer || (study.descriptor && String(study.descriptor).trim().length >= 12)),
    before: before !== null,
    after: after !== null,
    confounders: Array.isArray(study.otherChanges) && study.otherChanges.length > 0,
    problem: !!(study.problem && String(study.problem).trim().length >= 20),
    period: num(study.periodMonths) !== null && num(study.periodMonths) > 0,
    quote: !!(study.quote && study.quote.text && study.quote.name && study.quote.role),
    verifiable: study.verifiable === 'reference-call' || study.verifiable === 'public',
  };

  const results = FACTORS.map((f) => ({ ...f, pass: !!has[f.id] }));
  const total = results.filter((r) => r.pass).reduce((s, r) => s + r.pts, 0);
  const gaps = results.filter((r) => !r.pass).sort((a, b) => b.pts - a.pts);

  // A case study without a baseline is a testimonial. Say so rather than
  // scoring it as a weak case study - they need different fixes.
  const testimonialOnly = !has.before;

  let change = null;
  if (before !== null && after !== null && before !== 0) {
    const delta = after - before;
    const relative = (delta / Math.abs(before)) * 100;
    change = {
      delta,
      relativePct: Math.round(relative * 10) / 10,
      direction: delta === 0 ? 'flat' : delta > 0 ? 'up' : 'down',
    };
  }

  let band;
  if (testimonialOnly) band = 'TESTIMONIAL';
  else if (total >= 80) band = 'STRONG';
  else if (total >= 55) band = 'USABLE';
  else band = 'THIN';

  return { total, band, results, gaps, change, testimonialOnly, has };
}

/* ─────────────────────────── permission ─────────────────────────── */

const SCOPES = ['name', 'logo', 'numbers', 'quote'];

function checkPermission(consent) {
  if (!consent || typeof consent !== 'object') die('"consent" must be an object.');

  const covers = Array.isArray(consent.covers) ? consent.covers.map((s) => String(s).toLowerCase()) : [];
  const uses = Array.isArray(consent.uses) ? consent.uses.map((s) => String(s).toLowerCase()) : [];

  for (const u of uses) {
    if (!SCOPES.includes(u)) die(`"uses" contains "${u}", which is not one of: ${SCOPES.join(', ')}.`);
  }
  for (const c of covers) {
    if (!SCOPES.includes(c)) die(`"covers" contains "${c}", which is not one of: ${SCOPES.join(', ')}.`);
  }

  const blockers = [];
  const warnings = [];

  if (!consent.written) {
    blockers.push({
      id: 'unwritten',
      text: 'No written permission. A verbal yes from someone who has since left is not permission, and it is the person who did not give it who finds the page.',
    });
  }
  if (!consent.approver || !consent.approver.name || !consent.approver.role) {
    blockers.push({
      id: 'no-approver',
      text: 'No named approver with a role. "Marketing said it was fine" is not a record you can produce later.',
    });
  }

  const exceeded = uses.filter((u) => !covers.includes(u));
  for (const u of exceeded) {
    blockers.push({
      id: 'scope:' + u,
      text: `The asset uses the ${u} but permission does not cover it. Either get it covered or remove it.`,
    });
  }

  if (!consent.dated) {
    warnings.push('Permission is undated. Date it: scope questions surface years later.');
  }
  const review = num(consent.reviewMonths);
  if (review === null) {
    warnings.push('No review period. Set one (twelve months is usual) so a customer who churns or is acquired triggers a re-check.');
  } else if (review > 24) {
    warnings.push(`A ${review}-month review period is long. Companies change hands faster than that.`);
  }

  // What you may publish given what is actually covered.
  const permitted = SCOPES.filter((s) => covers.includes(s));
  const mustAnonymise = blockers.length > 0 || !covers.includes('name');

  return {
    ok: blockers.length === 0,
    blockers,
    warnings,
    permitted,
    mustAnonymise,
    fallback: mustAnonymise
      ? 'Publish it anonymised: sector, company size and region instead of the name, no logo, and the numbers only if "numbers" is covered. An anonymised case study with real numbers beats a named one you had to take down.'
      : null,
  };
}

/* ─────────────────────────── rendering ─────────────────────────── */

const bar = (pct) => '#'.repeat(Math.round(pct / 10)) + '.'.repeat(10 - Math.round(pct / 10));

function renderProof(study, r) {
  const L = [];
  L.push('');
  L.push('AAJ case study & proof');
  L.push('-'.repeat(66));
  L.push(`  Credibility  ${bar(r.total)}  ${r.total}/100   ${sentenceCase(r.band)}`);
  if (r.testimonialOnly) {
    L.push('');
    L.push('  This is a testimonial, not a case study. There is no baseline, so');
    L.push('  there is no claim: only a happy sentence. Both are worth having;');
    L.push('  they are not interchangeable, and a buyer comparing vendors knows it.');
  }
  if (r.change) {
    const c = r.change;
    L.push('');
    L.push(`  Movement     ${study.beforeValue} -> ${study.afterValue} ${study.metric || ''}`.trimEnd());
    L.push(`               ${c.relativePct > 0 ? '+' : ''}${c.relativePct}% over ${study.periodMonths || '?'} months`);
  }
  L.push('');
  L.push('What is there');
  r.results.filter((x) => x.pass).forEach((x) => L.push(`  [x] ${x.name}`));
  if (r.gaps.length) {
    L.push('');
    L.push('What is missing');
    r.gaps.forEach((g) => {
      L.push(`  [ ] ${g.name}  (+${g.pts})`);
      L.push(`      ${g.why}`);
    });
  }
  return L.join('\n');
}

function renderPermission(p) {
  const L = [];
  L.push('');
  L.push('Permission');
  L.push('-'.repeat(66));
  L.push(`  ${p.ok ? 'Cleared' : 'Not cleared'}; may publish: ${p.permitted.length ? p.permitted.join(', ') : 'nothing'}`);
  if (p.blockers.length) {
    L.push('');
    L.push('  Blockers');
    p.blockers.forEach((b) => L.push(`  !  ${b.text}`));
  }
  if (p.warnings.length) {
    L.push('');
    L.push('  Warnings');
    p.warnings.forEach((w) => L.push(`  -  ${w}`));
  }
  if (p.fallback) {
    L.push('');
    L.push('  Fallback');
    L.push('     ' + p.fallback);
  }
  return L.join('\n');
}

/* ─────────────────────────── cli ─────────────────────────── */

const DEMO = {
  study: {
    customer: 'Customer A (logistics)',
    descriptor: 'a 40-person freight broker in the Midwest',
    problem: 'quoting took three days, so buyers booked with whoever answered first',
    beforeValue: 72, afterValue: 4, metric: 'hours to quote',
    periodMonths: 6,
    otherChanges: ['hired two ops staff in month two'],
    quote: { text: 'We stopped losing deals to whoever replied first.', name: 'Dana Ruiz', role: 'COO' },
    verifiable: 'reference-call',
  },
  consent: {
    written: true,
    approver: { name: 'Dana Ruiz', role: 'COO' },
    dated: '2026-03-04',
    covers: ['numbers', 'quote'],
    reviewMonths: 12,
    uses: ['name', 'numbers', 'quote'],
  },
};

function main() {
  const arg = process.argv[2] === '--demo' ? undefined : process.argv[2];
  if (arg === '--help' || arg === '-h') {
    console.log(require('fs').readFileSync(__filename, 'utf8').split('*/')[0].replace(/^\/\*/, ''));
    process.exit(0);
  }
  let cfg;
  if (arg) {
    try { cfg = JSON.parse(arg); }
    catch (e) { die('Invalid JSON. Run --help for the schema.', e.message); }
    strictShapes(cfg, shapeRules());
    strictLimits(cfg, limitRules());
  } else {
    cfg = DEMO;
    console.log('(no config, so a demo: an anonymised freight broker, permission covering numbers and quote but not the name)');
  }

  if (!cfg.study && !cfg.consent) die('Give "study", "consent", or both.');
  // Strict numbers (AAJ engine audit, Nov 22, 2026): a word in a number field is refused, not read as
  // "no baseline". Before and after values may be negative (an NPS can be); months may not.
  const numField = (o, k, where, min) => {
    if (!o || o[k] == null || o[k] === '') return;
    if (typeof o[k] !== 'number' || !Number.isFinite(o[k]) || o[k] < min) die(`"${where}.${k}" must be ${min === -Infinity ? 'a number' : 'a number, 0 or more'} (got ${JSON.stringify(o[k])}).`);
  };
  numField(cfg.study, 'beforeValue', 'study', -Infinity); numField(cfg.study, 'afterValue', 'study', -Infinity);
  numField(cfg.study, 'periodMonths', 'study', 0); numField(cfg.consent, 'reviewMonths', 'consent', 0);

  if (cfg.study) {
    const r = scoreProof(cfg.study);
    console.log(renderProof(cfg.study, r));
  }
  if (cfg.consent) {
    const p = checkPermission(cfg.consent);
    console.log(renderPermission(p));
  }

  if (cfg.study && cfg.consent) {
    const r = scoreProof(cfg.study);
    const p = checkPermission(cfg.consent);
    console.log('');
    console.log('Verdict');
    console.log('-'.repeat(66));
    if (!p.ok && r.total >= 55) {
      console.log('  The proof is good enough to publish and the permission is not.');
      console.log('  Fix the permission: this is the cheaper half, and the only half');
      console.log('  that can force a takedown.');
    } else if (p.ok && r.total < 55) {
      console.log('  You may publish it, but it will not convince anyone yet.');
      console.log('  Close the gaps above before it goes on the site.');
    } else if (p.ok && r.total >= 55) {
      console.log('  Publishable as it stands. Keep the permission record with the asset.');
    } else {
      console.log('  Neither half is ready. Start with the baseline number: without it');
      console.log('  there is no case study to get permission for.');
    }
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
    ['study.metric', 'text'],
    ['consent.covers[]', 'text'],
    ['consent.uses[]', 'text']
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

module.exports = { scoreProof, checkPermission, FACTORS, SCOPES };
