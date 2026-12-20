#!/usr/bin/env node
/*
 * AAJ Funnel Leak Finder: engine
 * Part of the "funnel-leak-finder" Agent Skill.
 *
 * Names the funnel stage that cost the most wins (or purchases, or paid
 * subscribers) this period, measured against a baseline the user gives: last
 * period's counts, or target rates per stage.
 * It never names a leak from raw drop-off. The biggest percentage drop is
 * almost always the top of the funnel, and in a multiplicative funnel a 10%
 * relative lift at any stage gives the same 10% more wins, so raw drop-off
 * says nothing about where wins were lost. Without a baseline the engine shows
 * the stage rates and says no leak can be named.
 *
 * Usage
 *   node funnel-leak.js                    # demo (Example Co., invented numbers)
 *   node funnel-leak.js '<json-config>'    # your own
 *   node funnel-leak.js --help
 *
 * Config (JSON): this period's counts, plus ONE baseline: prior or targets.
 * Stage fields depend on "funnel". Give at least 3, consecutive (no gaps), as
 * whole numbers. The arithmetic is the same for every funnel.
 *
 *   "funnel"      stages, in order                               revenue field
 *   b2b (default) sessions, leads, mqls, sqls, opps, wins        revenuePerWin
 *   ecommerce     sessions, [views], carts, checkouts, purchases revenuePerPurchase
 *   app           installs, signups, activated, [trials], paid   revenuePerPaid
 *
 *   A stage in [brackets] is optional and may be left out in the middle:
 *   views (sessions that viewed a product page) and trials (people who
 *   started a trial). Without it, the step runs across it, such as
 *   sessionsToCarts or activatedToPaid.
 *
 *   b2b uses the marketing-report names. For ecommerce, count sessions at each
 *   stage (sessions with an add to cart, sessions that reached checkout,
 *   sessions that ended in an order), not events, so no stage is larger than
 *   the one before. For app, count the people who installed in the period and
 *   how far each got.
 *
 *   {
 *     "period": "Q3 2026",                 // optional label
 *     "sessions": 120000, "leads": 3000, "mqls": 1050, "sqls": 252, "opps": 126, "wins": 28,
 *     "revenuePerWin": 18000,              // optional: new revenue per win (needs wins as the last stage)
 *     "currency": "$",                     // optional
 *
 *     "prior": {                           // baseline (a): last period's counts, the same stages
 *       "period": "Q2 2026",
 *       "sessions": 110000, "leads": 2860, "mqls": 1001, "sqls": 320, "opps": 150, "wins": 36
 *     },
 *     // or
 *     "targets": {                         // baseline (b): your target rate per transition, as fractions
 *       "sessionsToLeads": 0.026, "leadsToMqls": 0.35, "mqlsToSqls": 0.3, "sqlsToOpps": 0.45, "oppsToWins": 0.25
 *     },
 *     "targetSource": "2026 operating plan" // optional: where the targets come from (recorded as given)
 *   }
 *
 *   An ecommerce funnel (Example Co., invented numbers):
 *   {
 *     "funnel": "ecommerce", "period": "Oct 2026",
 *     "sessions": 40000, "carts": 2400, "checkouts": 1200, "purchases": 684,
 *     "revenuePerPurchase": 60,
 *     "prior": { "period": "Sep 2026", "sessions": 38000, "carts": 2660, "checkouts": 1330, "purchases": 798 }
 *   }
 *   Target keys: sessionsToCarts, cartsToCheckouts, checkoutsToPurchases, and
 *   with views, sessionsToViews and viewsToCarts; for app: installsToSignups,
 *   signupsToActivated, activatedToPaid, and with trials, activatedToTrials
 *   and trialsToPaid.
 *
 *   Your own stages ("funnel": "custom"): 3 to 8 stages, each with a name, in
 *   order. Last period's counts and target rates are lists in the same order.
 *   {
 *     "funnel": "custom", "period": "Q3 2026",
 *     "stages": [ { "name": "Visitors", "count": 40000 },
 *                 { "name": "Demo requests", "count": 600, "one": "demo request" },
 *                 { "name": "Customers", "count": 30, "one": "customer" } ],
 *     "prior": { "period": "Q2 2026", "counts": [38000, 570, 36] },   // or
 *     "targets": [0.016, null],               // one per step, null for none
 *     "revenuePerOutcome": 24000              // revenue per one of the last stage
 *   }
 *   A name is one line, up to 40 characters, and each is used once. In a
 *   sentence it is written with a small first letter ("9.3 more demo
 *   requests") unless its first word is an abbreviation (MQLs). "one" is the
 *   name of one of them, so a printed 1 reads right ("1 more customer");
 *   without it, a 1 keeps the name as given.
 *
 *   "margin" (optional, any funnel): your margin on the revenue field, as a
 *   fraction (40% is 0.4). It needs the revenue field, and turns revenue lost
 *   into profit lost as well.
 *
 *   "fixes" (optional, any funnel): the fixes you found with other checks (a
 *   page audit, a five-second test, the signup scorer), each under the step it
 *   is for. Up to 60, each a line of up to 300 characters, with an optional
 *   source of up to 60. "step" is the step's key: sessionsToLeads, or s1ToS2
 *   for your own stages.
 *     "fixes": [ { "step": "mqlsToSqls", "fix": "Reply to every demo request within one hour",
 *                  "source": "Lead Handoff & SLA Checker" } ]
 *
 *   "tests" (optional, any funnel): the A/B tests you ran of a fix, each under
 *   its step, with the visitors and conversions of the current version
 *   ("control") and of the version with the fix ("variant"). "fix" names the
 *   fix tested as it is written in "fixes"; leave it out for a test of the
 *   step. Up to 60, one per fix or step.
 *     "tests": [ { "step": "mqlsToSqls", "fix": "Reply to every demo request within one hour",
 *                  "control": { "visitors": 520, "conversions": 125 },
 *                  "variant": { "visitors": 515, "conversions": 170 } } ]
 *
 *   Limits. A stage count is a whole number up to 1,000,000,000,000. The
 *   revenue field goes up to 1,000,000,000. "currency" is text ("$", "EUR"); a
 *   currency written in letters is printed with a space before the figure. A
 *   label ("period", "targetSource") is one line: line breaks become spaces.
 *
 * Counts from CRM contacts (b2b only): in place of the stage counts, give the contacts and
 * two date ranges, and the engine counts the stages itself. Use this when an
 * agent reads a CRM: it passes each contact's stage dates as the CRM returns
 * them and never counts or compares dates itself.
 *
 *   {
 *     "contacts": [                        // one object per contact: the date it entered each stage
 *       { "leads": "2026-07-03T14:22:05Z", "mqls": "2026-07-20", "sqls": null }
 *     ],
 *     "dates": { "from": "2026-07-01", "to": "2026-09-30" },        // this period, both days included
 *     "priorDates": { "from": "2026-04-01", "to": "2026-06-30" },   // optional: becomes the "prior" baseline
 *     "sessions": 120000, "priorSessions": 110000,                  // optional: sessions are not in a CRM
 *     "revenuePerWin": 18000, "margin": 0.4, "currency": "$", "targets": { ... }   // as above
 *   }
 *
 *   A date is YYYY-MM-DD, an ISO date-time (the date as written is used), or
 *   epoch milliseconds (read as a UTC date, between 1973 and 2100). A number
 *   outside that range is epoch seconds, a date written as a number (20260703)
 *   or microseconds: it is rejected with a hint, not read as a wrong date.
 *   Stages are leads, mqls, sqls, opps
 *   and wins; give at least 3 in a row across the contacts (2 with sessions).
 *   How it counts: a contact belongs to a period if its first stage date falls
 *   in it, and it counts for a stage if it entered that stage or a later one on
 *   or before the period's last day. So both periods get the same time to
 *   progress, a skipped stage counts as passed, and no stage is larger than the
 *   one before it. A contact with no stage dates is left out and reported.
 *   The result says how many contacts fell in each period and how many fell
 *   in neither. A period with no contacts in it stops the run.
 *
 * How a leak is named
 *   For each transition (one stage to the next): rate now = next / this.
 *   Wins lost at a stage = what the last stage would have been with that one
 *   stage at its baseline rate, holding the top-of-funnel count and every other
 *   stage at this period's rates, minus what it was. Stages at or above
 *   baseline are holding. The stage with the most wins lost is the leak. Each
 *   stage's figure holds the others still, so the figures do not add up to
 *   the total change.
 *
 * What a point and a stage are worth (no baseline needed, nothing ranked)
 *   One more point at a step, every other step as it is: the last stage times
 *   one point over the step's rate (a rate above 99% can only rise to 100%).
 *   It is not a ranking of where to act: a point is always worth the most where
 *   the rate is lowest, so the relative lift it stands for is printed beside it.
 *   10% more at the top, at this period's rates, is 10% more at the bottom.
 *   Each stage, at this period's rates: the share of it that reached the last
 *   stage, how many of it one of the last stage takes, and, with the revenue
 *   field, what one of it is worth (revenue x that share).
 *
 * How figures are printed
 *   A figure that is not zero never prints as zero, and two rates that differ
 *   never print as the same rate: each is shown with as many decimals as that
 *   takes (29.99% against 30.00%). A printed 1 takes the singular (1 more win).
 *   The arithmetic is in double precision. With counts in the hundreds of
 *   billions, two rates closer than about one part in a quadrillion are equal
 *   to the engine, and the stage is holding.
 *
 * The leak report
 *   Confirm a fix with a test: for each step below baseline, the people a
 *   50/50 A/B test needs in each version to tell this period's rate from the
 *   baseline rate, at 95% (two-sided) and 80% power, and that total against
 *   the people who reached the step this period. Two-proportion sample size
 *   without a continuity correction (Fleiss, Levin and Paik, Statistical
 *   Methods for Rates and Proportions, 3rd edition, Wiley, 2003, chapter 4),
 *   the same formula and inverse normal as AAJ's A/B Test Significance
 *   Calculator. The 95% and 80% are AAJ's choices. A fix that wins back only
 *   part of the shortfall needs a bigger test than the one printed.
 *   The fixes, in one order: the steps that lost the most first, then every
 *   other step in funnel order; within a step, the order given. A fix carries
 *   what its step lost against the baseline, not what the fix will win back.
 *   Did the fix work: each test is read as AAJ's A/B Test Significance
 *   Calculator reads it, so the two print the same p-value: the pooled
 *   two-proportion z-test (NIST/SEMATECH 7.3.3), two-sided at 95%, and a
 *   sample ratio check against the planned 50/50 split (chi-square, flagged
 *   below p = 0.0005, Fabijan et al., Microsoft Research, 2020). It is won,
 *   lost, no clear difference, not yet read, or check the split. Two rules
 *   are AAJ's choices: a test is read only once each version has the people
 *   the report sized for its step, because stopping a test early on a good
 *   p-value finds wins that are not there (Johari, Pekelis and Walsh, KDD
 *   2017); and only once each version has 5 conversions and 5 visitors who
 *   did not convert. With no size for the step (it is not below baseline, or
 *   the difference is too small to size), the test is read at the size it
 *   has, and the result says so.
 *
 * IS THE CHANGE REAL? (the noise check)
 *   Against a prior period: two-proportion z-test, pooled (NIST/SEMATECH
 *   e-Handbook of Statistical Methods, section 7.3.3). Against a target: one-
 *   proportion z-test (section 7.2.4). A change is "may be noise" when |z| is
 *   below 1.96 (95%, two-sided), or when the counts are too small for the test:
 *   fewer than 5 conversions or 5 non-conversions in either period (for a
 *   target, n x target or n x (1: target) below 5, NIST 7.2.4's condition).
 *   The 95% level and applying the 5-count condition to both periods are AAJ's
 *   choices.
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
// Three funnels. "b2b" is the default; its stage names and order are the marketing-report skill's.
// A funnel sets the stage names, their order, the revenue field and the wording. The arithmetic is
// the same for all three. No rates or benchmarks live here: every rate the engine judges against
// comes from the user's prior period or the user's targets.
// units: a stage's name inside a sentence ("9.3 more wins", "62.5 more MQLs"); ones: its singular, for a printed 1 ("1 more win").
// optional: stages that may be left out in the middle of a run; the step then runs across them.
var FUNNELS = {
  b2b: { label: 'B2B', stages: [['sessions', 'Sessions'], ['leads', 'Leads'], ['mqls', 'MQLs'], ['sqls', 'SQLs'], ['opps', 'Opportunities'], ['wins', 'Wins']],
    units: { sessions: 'sessions', leads: 'leads', mqls: 'MQLs', sqls: 'SQLs', opps: 'opportunities', wins: 'wins' },
    ones: { sessions: 'session', leads: 'lead', mqls: 'MQL', sqls: 'SQL', opps: 'opportunity', wins: 'win' },
    revenueField: 'revenuePerWin', counts: 'people or deals', exampleTarget: 'mqlsToSqls' },
  ecommerce: { label: 'Ecommerce', stages: [['sessions', 'Sessions'], ['views', 'Product page views'], ['carts', 'Add to cart'], ['checkouts', 'Checkout'], ['purchases', 'Purchases']],
    units: { sessions: 'sessions', views: 'product page view sessions', carts: 'add-to-cart sessions', checkouts: 'checkout sessions', purchases: 'purchases' },
    ones: { sessions: 'session', views: 'product page view session', carts: 'add-to-cart session', checkouts: 'checkout session', purchases: 'purchase' },
    optional: ['views'], revenueField: 'revenuePerPurchase', counts: 'sessions or orders', exampleTarget: 'checkoutsToPurchases' },
  app: { label: 'Subscription app', stages: [['installs', 'Installs'], ['signups', 'Sign-ups'], ['activated', 'Activated'], ['trials', 'Started trial'], ['paid', 'Paid']],
    units: { installs: 'installs', signups: 'sign-ups', activated: 'activated users', trials: 'started trials', paid: 'paid subscribers' },
    ones: { installs: 'install', signups: 'sign-up', activated: 'activated user', trials: 'started trial', paid: 'paid subscriber' },
    optional: ['trials'], revenueField: 'revenuePerPaid', counts: 'people', exampleTarget: 'activatedToPaid' }
};
var FUNNEL_KEYS = Object.keys(FUNNELS);
var DEFAULT_FUNNEL = 'b2b';
var MIN_STAGES = 3;
var Z_CRIT = 1.96;   // AAJ's choice: 95%, two-sided
var MIN_COUNT = 5;   // NIST 7.2.4's condition for the normal approximation; AAJ applies it to both periods
// Limits on what is read, so every figure printed is a real number: a stage count up to a trillion, and
// revenue per win, purchase or paid subscriber up to a billion. A JavaScript number holds a whole number
// exactly up to about 9 quadrillion; these keep every count far inside that.
var MAX_COUNT = 1e12, MAX_REVENUE = 1e9;
var SOURCES = {
  twoProportion: { who: 'NIST/SEMATECH e-Handbook of Statistical Methods', title: '7.3.3. How can we determine whether two processes produce the same proportion of defectives?', url: 'https://www.itl.nist.gov/div898/handbook/prc/section3/prc33.htm' },
  oneProportion: { who: 'NIST/SEMATECH e-Handbook of Statistical Methods', title: '7.2.4. Does the proportion of defectives meet requirements?', url: 'https://www.itl.nist.gov/div898/handbook/prc/section2/prc24.htm' },
  sampleSize: { who: 'Fleiss, Levin and Paik', title: 'Statistical Methods for Rates and Proportions, 3rd edition (Wiley, 2003), chapter 4: the sample size for comparing two proportions, without a continuity correction', url: null },
  sampleRatio: { who: 'Fabijan et al., Microsoft Research', title: 'Diagnosing Sample Ratio Mismatch in A/B Testing (2020)', url: 'https://www.microsoft.com/en-us/research/articles/diagnosing-sample-ratio-mismatch-in-a-b-testing/' },
  peeking: { who: 'Johari, Pekelis and Walsh', title: 'Peeking at A/B Tests: Why it matters, and what to do about it (KDD 2017)', url: 'https://doi.org/10.1145/3097983.3097992' }
};
// The leak report (Dec 2026). A fix the reader found with another check (a page audit, a five-second
// test, the signup scorer) is listed under the step it is for, in the order of what that step lost.
// Up to 60 fixes, each one line of up to 300 characters, with a source of up to 60.
var MAX_FIXES = 60, FIX_MAX = 300, SOURCE_MAX = 60;
// Confirming a fix with a test: for each step below its baseline, the people a 50/50 A/B test needs in
// each version to tell this period's rate from the baseline rate. 95% (two-sided) and 80% power are
// AAJ's choices, and the defaults of AAJ's A/B Test Significance Calculator, whose formula and inverse
// normal (Acklam's algorithm) this uses, so the two give the same size.
var CONFIRM = { confidence: 0.95, power: 0.8 };
// Reading the test of a fix (Dec 2026). After the report sizes a test, the reader runs it and gives each
// version's visitors and conversions: "control" is the current version, "variant" the one with the fix.
// It is read as AAJ's A/B Test Significance Calculator reads it, so the two print the same p-value: the
// pooled two-proportion z-test (NIST/SEMATECH 7.3.3) with the calculator's normal distribution, two-sided
// at 95%, and the calculator's sample ratio check against the planned 50/50 split, a chi-square test
// flagged below p = 0.0005 as Microsoft's experimentation platform does (Fabijan et al., 2020). Two rules
// are AAJ's choices. A test is read only once each version has the people the report sized for its step,
// because looking at a test before then and stopping on a good p-value finds wins that are not there
// (Johari, Pekelis and Walsh, KDD 2017). And only once each version has at least 5 conversions and 5
// visitors who did not convert, the condition the noise check uses. Up to 60 tests.
var MAX_TESTS = 60, SPLIT_P = 0.0005;
var TEST_LABELS = { won: 'Won', lost: 'Lost', 'no-difference': 'No clear difference', running: 'Not yet read', 'too-few': 'Not yet read', 'split-mismatch': 'Check the split' };

function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }
function transitionKey(a, b) { return a + 'To' + cap(b); }
// Each funnel's stage keys, transition keys and allowed fields, worked out from its stages: once for the
// three built-in funnels, and for each run of a funnel with the reader's own stage names.
function prepare(F, name) {
  F.key = name;
  F.stageKeys = F.stages.map(function (s) { return s[0]; });
  F.optional = F.optional || [];
  // Every step a run of stages can make, in funnel order: next-door stages, and stages with only
  // optional stages between them (sessionsToCarts when views is left out).
  F.transitionKeys = [];
  for (var fi = 0; fi < F.stageKeys.length; fi++) {
    for (var tj = fi + 1; tj < F.stageKeys.length; tj++) {
      F.transitionKeys.push(transitionKey(F.stageKeys[fi], F.stageKeys[tj]));
      if (F.optional.indexOf(F.stageKeys[tj]) < 0) break;
    }
  }
  F.fields = ['period'].concat(F.stageKeys, [F.revenueField, 'margin', 'currency', 'prior', 'targets', 'targetSource', 'funnel', 'fixes', 'tests']);
  F.priorFields = ['period'].concat(F.stageKeys);
  return F;
}
FUNNEL_KEYS.forEach(function (name) { prepare(FUNNELS[name], name); });

// A funnel with the reader's own stage names ("funnel": "custom"): 3 to 8 stages, each named, in order.
// Inside, the stages are s1, s2, ... and the steps s1ToS2, s2ToS3, ...; every check and figure is the
// same as for the built-in funnels. A stage's name is its label, and in a sentence it is the name with
// its first letter lower case ("Demo requests" -> "9.3 more demo requests"), unless the first word is
// an abbreviation (MQLs, QA). "one", optional, is the name of one of them ("demo request"), so a
// printed 1 reads right; without it a 1 keeps the name as given.
var CUSTOM = 'custom', MAX_CUSTOM = 8, NAME_MAX = 40, REV_CUSTOM = 'revenuePerOutcome';
var CUSTOM_FIELDS = ['funnel', 'period', 'stages', REV_CUSTOM, 'margin', 'currency', 'prior', 'targets', 'targetSource', 'fixes', 'tests'];
function unitOf(name) {
  var first = name.split(' ')[0];
  return /[A-Z].*[A-Z]/.test(first) ? name : name.charAt(0).toLowerCase() + name.slice(1);
}
function customFunnel(stages) {
  var F = { label: 'Your own', stages: [], units: {}, ones: {}, optional: [], revenueField: REV_CUSTOM, counts: 'whatever each stage counts', exampleTarget: 's1ToS2', custom: true };
  stages.forEach(function (x, i) {
    var k = 's' + (i + 1);
    F.stages.push([k, x.name]); F.units[k] = unitOf(x.name); F.ones[k] = x.one ? unitOf(x.one) : F.units[k];
  });
  return prepare(F, CUSTOM);
}
// A custom stage's count, checked under the stage's own name (the shared checks would name it s2).
function customCount(v, name, where) {
  if (!isNum(v)) throw inputError(where + 'the count for "' + name + '" must be a number (got ' + show(v) + ').');
  if (v < 0 || Math.floor(v) !== v) throw inputError(where + 'the count for "' + name + '" must be a whole number, 0 or more (got ' + v + ').');
  if (v > MAX_COUNT) throw inputError(where + 'the count for "' + name + '" is too large to read (got ' + v + ').', 'A stage count can be up to ' + MAX_COUNT.toLocaleString('en-US') + '.');
  return v;
}
// Reads { stages: [{ name, count, one? }], prior: { period?, counts: [...] }, targets: [rate or null, ...] }
// and returns the funnel and the same config in the engine's own form, keyed s1, s2, ...
function readCustom(cfg) {
  Object.keys(cfg).forEach(function (k) {
    if (CUSTOM_FIELDS.indexOf(k) < 0) throw inputError('Unknown field "' + k + '".', k === 'revenuePerWin' || k === 'revenuePerPurchase' || k === 'revenuePerPaid' ? 'For a funnel with your own stages the revenue field is "' + REV_CUSTOM + '": revenue per one of the last stage.' : 'Allowed with "funnel": "custom": ' + CUSTOM_FIELDS.join(', ') + '.');
  });
  var list = cfg.stages;
  if (!Array.isArray(list)) throw inputError('"stages" must be a list of your stages, in order, such as [{"name": "Visitors", "count": 12000}, ...] (got ' + show(list) + ').');
  if (list.length < MIN_STAGES || list.length > MAX_CUSTOM) throw inputError('Give ' + MIN_STAGES + ' to ' + MAX_CUSTOM + ' stages (got ' + list.length + ').');
  var seen = {}, out = { funnel: CUSTOM };
  var stages = list.map(function (x, i) {
    var where = 'stages[' + i + ']: ';
    if (!x || typeof x !== 'object' || Array.isArray(x)) throw inputError(where + 'must be an object such as {"name": "Visitors", "count": 12000} (got ' + show(x) + ').');
    Object.keys(x).forEach(function (k) { if (['name', 'count', 'one'].indexOf(k) < 0) throw inputError(where + 'unknown field "' + k + '".', 'Allowed: name, count, one.'); });
    if (typeof x.name !== 'string' || !clean(x.name, NAME_MAX)) throw inputError(where + '"name" must be text, such as "Demo requests" (got ' + show(x.name) + ').');
    var name = clean(x.name, NAME_MAX), lower = name.toLowerCase();
    if (seen[lower]) throw inputError(where + 'the name "' + name + '" is used twice.', 'Give each stage its own name.');
    seen[lower] = true;
    if (x.one != null && (typeof x.one !== 'string' || !clean(x.one, NAME_MAX))) throw inputError(where + '"one" must be text, such as "demo request" (got ' + show(x.one) + ').');
    if (x.count == null) throw inputError(where + '"count" is missing for "' + name + '".', 'Every stage you name needs a count.');
    out['s' + (i + 1)] = customCount(x.count, name, where);
    return { name: name, one: x.one == null ? null : clean(x.one, NAME_MAX) };
  });
  var F = customFunnel(stages);
  ['period', REV_CUSTOM, 'margin', 'currency', 'targetSource', 'fixes', 'tests'].forEach(function (k) { if (cfg[k] !== undefined) out[k] = cfg[k]; });
  if (cfg.prior != null) {
    var p = cfg.prior;
    if (!p || typeof p !== 'object' || Array.isArray(p)) throw inputError('prior must be {"counts": [...]}, one count per stage, in the same order (got ' + show(p) + ').');
    Object.keys(p).forEach(function (k) { if (k !== 'period' && k !== 'counts') throw inputError('prior: unknown field "' + k + '".', 'Allowed: period, counts.'); });
    if (!Array.isArray(p.counts) || p.counts.length !== stages.length) throw inputError('prior: "counts" must list one count per stage (' + stages.length + '), in the same order (got ' + show(p.counts) + ').');
    out.prior = {}; if (p.period !== undefined) out.prior.period = p.period;
    p.counts.forEach(function (v, i) { if (v == null) throw inputError('prior: the count for "' + stages[i].name + '" is missing.'); out.prior['s' + (i + 1)] = customCount(v, stages[i].name, 'prior: '); });
  }
  if (cfg.targets != null) {
    var t = cfg.targets;
    if (!Array.isArray(t) || t.length !== stages.length - 1) throw inputError('"targets" must list one target rate per step (' + (stages.length - 1) + '), as fractions, with null for a step that has none, such as [0.3, null, 0.5] (got ' + show(t) + ').');
    out.targets = {};
    t.forEach(function (v, i) {
      if (v === null) return;
      if (!isNum(v) || v <= 0 || v > 1) throw inputError('targets: the rate for ' + stages[i].name + ' to ' + stages[i + 1].name + ' must be above 0 and up to 1 (got ' + show(v) + ').', 'Write 30% as 0.3.');
      out.targets['s' + (i + 1) + 'ToS' + (i + 2)] = v;
    });
    if (!Object.keys(out.targets).length) throw inputError('"targets" has no rate.', 'Give a target rate for at least one step, or leave "targets" out.');
  }
  return { F: F, cfg: out };
}
// The b2b names under their first names, for the code outside the core that reads a CRM.
var STAGES = FUNNELS.b2b.stages, STAGE_KEYS = FUNNELS.b2b.stageKeys, TRANSITION_KEYS = FUNNELS.b2b.transitionKeys, UNITS = FUNNELS.b2b.units;

function inputError(msg, hint) { var e = new Error(msg); e.hint = hint; e.isInputError = true; return e; }
function isNum(v) { return typeof v === 'number' && isFinite(v); }
// What was given, for an error message: short, on one line, and never "undefined" or a thrown error.
function show(v) {
  if (v === undefined) return 'nothing';
  if (typeof v === 'number' && !isFinite(v)) return 'a number that is not finite';
  var t; try { t = JSON.stringify(v); } catch (e) { t = null; }
  if (typeof t !== 'string') t = typeof v === 'bigint' ? String(v) + 'n' : 'a value that cannot be read';
  return t.length > 80 ? t.slice(0, 77) + '...' : t;
}
// Round off floating-point noise: to 9 decimals for a figure under a million, and to 15 significant digits
// above that. (Multiplying a large figure by 1e9 to round it moves it by a hair.)
function tidy(v) {
  var a = Math.abs(v);
  if (a < 1e6) return Math.round(v * 1e9) / 1e9 + 0;   // + 0: never minus zero
  return a < 1e15 ? +v.toFixed(15 - String(Math.floor(a)).length) : v;
}
// A label is one line of plain text: line breaks, tabs and control characters become a space, so a label
// cannot add lines of its own to the printed result.
function clean(v, max) { return String(v).replace(/[\s\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').trim().slice(0, max); }

// Reads the stage counts of one block (this period, or prior). Returns [{key,label,count}] in order.
function readStages(c, where, F) {
  var got = [], STAGE_KEYS = F.stageKeys;   // this funnel's stages, not the b2b names
  STAGE_KEYS.forEach(function (k, n) {
    if (c[k] == null) return;
    var v = c[k];
    if (!isNum(v)) throw inputError(where + '"' + k + '" must be a number (got ' + show(v) + ').');
    if (v < 0 || Math.floor(v) !== v) throw inputError(where + '"' + k + '" must be a whole number, 0 or more (got ' + v + ').', 'Stage counts are counts of ' + F.counts + '.');
    if (v > MAX_COUNT) throw inputError(where + '"' + k + '" is too large to read (got ' + v + ').', 'A stage count can be up to ' + MAX_COUNT.toLocaleString('en-US') + '.');
    got.push({ key: k, label: F.stages[n][1], count: v + 0 });   // + 0: minus zero is zero
  });
  if (got.length < MIN_STAGES) throw inputError(where + 'Give at least ' + MIN_STAGES + ' funnel stages (got ' + got.length + ').', 'Stages, in order: ' + STAGE_KEYS.join(', ') + '.');
  for (var i = 1; i < got.length; i++) {
    var a = STAGE_KEYS.indexOf(got[i - 1].key), b = STAGE_KEYS.indexOf(got[i].key);
    var gap = STAGE_KEYS.slice(a + 1, b).filter(function (k) { return F.optional.indexOf(k) < 0; });
    if (gap.length) throw inputError(where + 'Stages must be consecutive: "' + got[i - 1].key + '" is followed by "' + got[i].key + '" but "' + gap.join('", "') + '" is missing.', 'Stages, in order: ' + STAGE_KEYS.join(', ') + '. Give a run of them with no gaps' + (F.optional.length ? ' (' + F.optional.join(', ') + ' may be left out)' : '') + '.');
    if (got[i].count > got[i - 1].count) throw inputError(where + got[i].label + ' (' + fmtCount(got[i].count) + ') is more than ' + got[i - 1].label + ' (' + fmtCount(got[i - 1].count) + '); each stage must be no larger than the one before it.');
    if (got[i - 1].count === 0) throw inputError(where + got[i - 1].label + ' is 0, so the rate to ' + got[i].label + ' cannot be computed.', 'Every stage except the last must be above 0.');
  }
  return got;
}
function readLabel(c, k, where) {
  if (c[k] == null) return null;
  if (typeof c[k] !== 'string') throw inputError(where + '"' + k + '" must be text (got ' + show(c[k]) + ').');
  return clean(c[k], 120) || null;
}
// A field that belongs to another funnel gets a hint that names the funnel to set.
function otherFunnel(k, F) {
  if (!F) return null;
  if (FUNNEL_KEYS.some(function (n) { return n !== F.key && FUNNELS[n].revenueField === k; })) return 'For the ' + F.key + ' funnel the revenue field is "' + F.revenueField + '".';
  var hit = FUNNEL_KEYS.filter(function (n) { return n !== F.key && FUNNELS[n].stageKeys.indexOf(k) >= 0; })[0];
  return hit ? '"' + k + '" belongs to the ' + hit + ' funnel: set "funnel": "' + hit + '" to use it.' : null;
}
// Fields that are read only beside "contacts" (the engine's own CRM counting, outside this core).
var CONTACT_ONLY = ['dates', 'priorDates', 'priorSessions'];
function checkFields(c, allowed, where, F) {
  if (!c || typeof c !== 'object' || Array.isArray(c)) throw inputError(where ? where.replace(/: $/, '') + ' must be a JSON object.' : 'The config must be a JSON object.');
  Object.keys(c).forEach(function (k) {
    if (allowed.indexOf(k) < 0) throw inputError(where + 'Unknown field "' + k + '".', otherFunnel(k, F) || (!where && CONTACT_ONLY.indexOf(k) >= 0 ? '"' + k + '" is read only with "contacts". With stage counts, give last period\'s counts in "prior".' : 'Allowed: ' + allowed.join(', ') + '.'));
  });
}
function readFunnel(cfg) {
  var v = cfg && typeof cfg === 'object' && !Array.isArray(cfg) ? cfg.funnel : null;
  if (v == null) return FUNNELS[DEFAULT_FUNNEL];
  if (typeof v !== 'string' || (FUNNEL_KEYS.indexOf(v) < 0 && v !== CUSTOM)) throw inputError('"funnel" must be one of: ' + FUNNEL_KEYS.concat([CUSTOM]).join(', ') + ' (got ' + show(v) + ').', 'Leave it out for the b2b funnel.');
  return FUNNELS[v] || null;
}

function normalise(cfg) {
  var F = readFunnel(cfg);
  if (!F) { var c = readCustom(cfg); F = c.F; cfg = c.cfg; }
  var REV = F.revenueField;
  checkFields(cfg, F.fields, '', F);
  var s = { period: readLabel(cfg, 'period', ''), stages: readStages(cfg, '', F) };
  // The revenue field keeps its funnel's name: revenuePerWin, revenuePerPurchase or revenuePerPaid.
  s[REV] = null;
  if (cfg.currency != null && typeof cfg.currency !== 'string') throw inputError('"currency" must be text, such as "$" or "EUR" (got ' + show(cfg.currency) + ').');
  // A currency label with a digit in it would run into every figure: "12" makes 300 read as 12300 (AAJ engine audit, Dec 13, 2026).
  if (typeof cfg.currency === 'string' && /\d/.test(cfg.currency)) throw inputError('"currency" is a label such as "$" or "EUR", with no digits (got ' + show(cfg.currency) + ').');
  s.currency = cfg.currency == null ? '$' : clean(cfg.currency, 4); s.prior = null; s.targets = null; s.targetSource = null; s.funnel = F.key;
  Object.defineProperty(s, 'F', { value: F, enumerable: false });   // the funnel itself, for run(); not part of the result's JSON
  if (cfg[REV] != null) {
    var lastKey = F.stageKeys[F.stageKeys.length - 1], lastUnit = F.units[lastKey];
    if (!isNum(cfg[REV]) || cfg[REV] < 0) throw inputError('"' + REV + '" must be a number, 0 or more (got ' + show(cfg[REV]) + ').');
    if (cfg[REV] > MAX_REVENUE) throw inputError('"' + REV + '" is too large to read (got ' + cfg[REV] + ').', 'It can be up to ' + MAX_REVENUE.toLocaleString('en-US') + '.');
    if (s.stages[s.stages.length - 1].key !== lastKey) throw inputError('"' + REV + '" needs "' + lastKey + '" as the last stage you give.', 'Without ' + lastUnit + ', the engine counts what is lost in your last stage, not in ' + lastUnit + '.');
    s[REV] = cfg[REV] + 0;
  }
  s.margin = null;
  if (cfg.margin != null) {
    if (!isNum(cfg.margin) || cfg.margin <= 0 || cfg.margin > 1) throw inputError('"margin" must be a fraction above 0 and up to 1 (got ' + show(cfg.margin) + ').', 'Write 40% as 0.4.');
    if (s[REV] === null) throw inputError('"margin" needs "' + REV + '": it is your margin on that revenue.');
    s.margin = cfg.margin;
  }
  if (cfg.prior != null && cfg.targets != null) throw inputError('Give one baseline: "prior" or "targets", not both.', 'Run the engine twice to compare against each.');
  if (cfg.targetSource != null && cfg.targets == null) throw inputError('"targetSource" describes "targets"; give the targets too, or leave it out.');
  var keys = s.stages.map(function (x) { return x.key; });
  if (cfg.prior != null) {
    checkFields(cfg.prior, F.priorFields, 'prior: ', F);
    var p = readStages(cfg.prior, 'prior: ', F);
    var pk = p.map(function (x) { return x.key; });
    if (pk.join() !== keys.join()) throw inputError('prior: give the same stages as this period (' + keys.join(', ') + '); got ' + pk.join(', ') + '.');
    s.prior = { period: readLabel(cfg.prior, 'period', 'prior: '), stages: p };
  }
  if (cfg.targets != null) {
    var allowedT = [];
    for (var i = 1; i < keys.length; i++) allowedT.push(transitionKey(keys[i - 1], keys[i]));
    if (!cfg.targets || typeof cfg.targets !== 'object' || Array.isArray(cfg.targets)) throw inputError('"targets" must be a JSON object of target rates, such as {"' + F.exampleTarget + '": 0.3}.');
    var t = {};
    Object.keys(cfg.targets).forEach(function (k) {
      if (allowedT.indexOf(k) < 0) throw inputError('targets: unknown or unused transition "' + k + '".', 'For the stages you gave, the transitions are: ' + allowedT.join(', ') + '.');
      var v = cfg.targets[k];
      if (!isNum(v) || v <= 0 || v > 1) throw inputError('targets: "' + k + '" must be a rate above 0 and up to 1 (got ' + show(v) + ').', 'Write 30% as 0.3.');
      t[k] = v;
    });
    if (!Object.keys(t).length) throw inputError('"targets" is empty.', 'Give a target rate for at least one of: ' + allowedT.join(', ') + '.');
    s.targets = t;
    s.targetSource = readLabel(cfg, 'targetSource', '');
  }
  s.fixes = readFixes(cfg.fixes, s.stages, F);
  s.tests = readTests(cfg.tests, s.stages, F);
  return s;
}
// The steps of the stages given, in order, and each step's name ("Sessions to Leads").
function stepsOf(stages) {
  var steps = [], names = {};
  for (var i = 1; i < stages.length; i++) { var k = transitionKey(stages[i - 1].key, stages[i].key); steps.push(k); names[k] = stages[i - 1].label + ' to ' + stages[i].label; }
  return { steps: steps, names: names };
}
// The fixes for the leak report: [{ step, fix, source? }], each step one of the steps of the stages given.
function readFixes(v, stages, F) {
  if (v == null) return [];
  var so = stepsOf(stages), steps = so.steps, names = so.names;
  var eg = '{"step": "' + steps[0] + '", "fix": "Cut the form to three fields"}';
  if (!Array.isArray(v)) throw inputError('"fixes" must be a list such as [' + eg + '] (got ' + show(v) + ').');
  if (v.length > MAX_FIXES) throw inputError('"fixes" can hold up to ' + MAX_FIXES + ' fixes (got ' + v.length + ').', 'Keep the ones you would act on first.');
  return v.map(function (x, n) {
    var where = 'fixes[' + n + ']: ';
    if (!x || typeof x !== 'object' || Array.isArray(x)) throw inputError(where + 'must be an object such as ' + eg + ' (got ' + show(x) + ').');
    Object.keys(x).forEach(function (k) { if (['step', 'fix', 'source'].indexOf(k) < 0) throw inputError(where + 'unknown field "' + k + '".', 'Allowed: step, fix, source.'); });
    if (typeof x.step !== 'string' || steps.indexOf(x.step) < 0) throw inputError(where + '"step" must be one of the steps of the stages you gave (got ' + show(x.step) + ').', 'Steps: ' + steps.map(function (k) { return F.custom ? k + ' (' + names[k] + ')' : k; }).join(', ') + '.');
    if (typeof x.fix !== 'string' || !clean(x.fix, FIX_MAX)) throw inputError(where + '"fix" must be text, such as "Cut the form to three fields" (got ' + show(x.fix) + ').');
    if (x.source != null && (typeof x.source !== 'string' || !clean(x.source, SOURCE_MAX))) throw inputError(where + '"source" must be text, such as "Signup Flow Friction Scorer" (got ' + show(x.source) + ').');
    return { step: x.step, fix: clean(x.fix, FIX_MAX), source: x.source == null ? null : clean(x.source, SOURCE_MAX) };
  });
}
// One version of a test: { visitors, conversions }, whole numbers, at least one visitor.
function readArm(v, name, where) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw inputError(where + '"' + name + '" must be an object such as {"visitors": 9800, "conversions": 118} (got ' + show(v) + ').');
  Object.keys(v).forEach(function (k) { if (k !== 'visitors' && k !== 'conversions') throw inputError(where + name + ': unknown field "' + k + '".', 'Allowed: visitors, conversions.'); });
  ['visitors', 'conversions'].forEach(function (k) {
    var x = v[k];
    if (!isNum(x)) throw inputError(where + name + ': "' + k + '" must be a number (got ' + show(x) + ').');
    if (x < 0 || Math.floor(x) !== x) throw inputError(where + name + ': "' + k + '" must be a whole number, 0 or more (got ' + x + ').');
    if (x > MAX_COUNT) throw inputError(where + name + ': "' + k + '" is too large to read (got ' + x + ').', 'It can be up to ' + MAX_COUNT.toLocaleString('en-US') + '.');
  });
  if (v.visitors < 1) throw inputError(where + name + ': "visitors" must be at least 1.');
  if (v.conversions > v.visitors) throw inputError(where + name + ': "conversions" (' + v.conversions + ') cannot be more than "visitors" (' + v.visitors + ').');
  return { visitors: v.visitors + 0, conversions: v.conversions + 0 };
}
// The tests of fixes, for the leak report: [{ step, fix?, control: { visitors, conversions }, variant: { ... } }].
// "fix" names the fix tested, as it is written in "fixes"; without it the test is of the step.
function readTests(v, stages, F) {
  if (v == null) return [];
  var so = stepsOf(stages), steps = so.steps, names = so.names;
  var eg = '{"step": "' + steps[0] + '", "control": {"visitors": 9800, "conversions": 118}, "variant": {"visitors": 9790, "conversions": 160}}';
  if (!Array.isArray(v)) throw inputError('"tests" must be a list such as [' + eg + '] (got ' + show(v) + ').');
  if (v.length > MAX_TESTS) throw inputError('"tests" can hold up to ' + MAX_TESTS + ' tests (got ' + v.length + ').', 'Keep the ones you are reading now.');
  var seen = {};
  return v.map(function (x, n) {
    var where = 'tests[' + n + ']: ';
    if (!x || typeof x !== 'object' || Array.isArray(x)) throw inputError(where + 'must be an object such as ' + eg + ' (got ' + show(x) + ').');
    Object.keys(x).forEach(function (k) { if (['step', 'fix', 'control', 'variant'].indexOf(k) < 0) throw inputError(where + 'unknown field "' + k + '".', 'Allowed: step, fix, control, variant.'); });
    if (typeof x.step !== 'string' || steps.indexOf(x.step) < 0) throw inputError(where + '"step" must be one of the steps of the stages you gave (got ' + show(x.step) + ').', 'Steps: ' + steps.map(function (k) { return F.custom ? k + ' (' + names[k] + ')' : k; }).join(', ') + '.');
    if (x.fix != null && (typeof x.fix !== 'string' || !clean(x.fix, FIX_MAX))) throw inputError(where + '"fix" must be text, the fix as it is written in "fixes" (got ' + show(x.fix) + ').', 'Leave it out for a test of the step.');
    var fix = x.fix == null ? null : clean(x.fix, FIX_MAX), key = x.step + '\n' + (fix === null ? '' : fix);
    if (seen[key]) throw inputError(where + 'a second test of the same ' + (fix === null ? 'step' : 'fix') + '.', 'Give each test once, with its latest counts.');
    seen[key] = true;
    return { step: x.step, fix: fix, control: readArm(x.control, 'control', where), variant: readArm(x.variant, 'variant', where) };
  });
}

// The noise check. Returns { test, z, verdict: 'clear' | 'may-be-noise', reason }.
function noiseVsPrior(x1, n1, x2, n2) {
  var r = { test: 'two-proportion z-test', z: null, source: 'twoProportion' };
  if (Math.min(x1, n1 - x1, x2, n2 - x2) < MIN_COUNT) { r.verdict = 'may-be-noise'; r.reason = 'too-few'; return r; }
  var p = (x1 + x2) / (n1 + n2);
  r.z = tidy((x1 / n1 - x2 / n2) / Math.sqrt(p * (1 - p) * (1 / n1 + 1 / n2)));
  r.verdict = Math.abs(r.z) < Z_CRIT ? 'may-be-noise' : 'clear'; r.reason = r.verdict === 'clear' ? 'significant' : 'not-significant';
  return r;
}
function noiseVsTarget(x, n, p0) {
  var r = { test: 'one-proportion z-test', z: null, source: 'oneProportion' };
  if (Math.min(n * p0, n * (1 - p0)) < MIN_COUNT) { r.verdict = 'may-be-noise'; r.reason = 'too-few'; return r; }
  r.z = tidy((x / n - p0) / Math.sqrt(p0 * (1 - p0) / n));
  r.verdict = Math.abs(r.z) < Z_CRIT ? 'may-be-noise' : 'clear'; r.reason = r.verdict === 'clear' ? 'significant' : 'not-significant';
  return r;
}

// Display helpers, shared by the CLI and any page that runs this engine, so both print the same figures.
// Two rules hold for every figure: a figure that is not zero never prints as zero, and two rates that
// differ never print as the same rate. Each is printed with as many decimals as that takes.
var MAX_DECIMALS = 20;
function isZeroText(t) { return /^[0.]*$/.test(t); }
// v with at least `least` decimals, and more while it would print as zero.
function shown(v, least) {
  var a = Math.abs(v), d = least, t = a.toFixed(d);
  while (a > 0 && isZeroText(t) && d < MAX_DECIMALS) t = a.toFixed(++d);
  return { text: t, decimals: d };
}
function rateDecimals(r) {
  var v = r * 100, d = shown(v, v < 1 && v > 0 ? 2 : 1).decimals;
  while (r < 1 && d < MAX_DECIMALS && Number(v.toFixed(d)) >= 100) d++;   // under 100% never prints as 100%
  return d;
}
function fmtRate(r) { return (r * 100).toFixed(rateDecimals(r)) + '%'; }
// A rate beside its baseline: the same number of decimals for both, enough to tell them apart.
function fmtRates(r, base) {
  var d = Math.max(rateDecimals(r), rateDecimals(base));
  while (r !== base && d < MAX_DECIMALS && (r * 100).toFixed(d) === (base * 100).toFixed(d)) d++;
  return { rate: (r * 100).toFixed(d) + '%', base: (base * 100).toFixed(d) + '%' };
}
function fmtPts(d) { var v = d * 100, a = Math.abs(v); return (v > 0 ? '+' : v < 0 ? '-' : '') + shown(a, a < 1 && a > 0 ? 2 : 1).text + ' pts'; }
function fmtRel(x) { if (x === null) return 'n/a'; var v = x * 100; return (v > 0 ? '+' : v < 0 ? '-' : '') + shown(Math.abs(v), 1).text + '%'; }
// A count to one decimal, with separators. A count above zero that would round to 0 keeps its first digits (0.04).
function fmtCount(v) {
  var a = Math.abs(v), t = (Math.round(a * 10) / 10 + 0).toLocaleString('en-US');
  if (a > 0 && t === '0') t = shown(a, 2).text;
  return (v < 0 && !isZeroText(t) ? '-' : '') + t;
}
// A count with its unit: "9.3 wins", "1 win", "0.04 wins". unit is { unit, one } (the result's outcome).
function fmtUnits(v, unit) { var t = fmtCount(v); return t + ' ' + (t === '1' && unit.one ? unit.one : unit.unit); }
// z to two decimals. A z under the cut-off never prints as the cut-off: 1.9596 is "1.9596", not "1.96".
function fmtZ(z) {
  var d = 2, t = z.toFixed(d);
  while (Math.abs(z) < Z_CRIT && Math.abs(Number(t)) >= Z_CRIT && d < MAX_DECIMALS) t = z.toFixed(++d);
  return isZeroText(t.replace('-', '')) ? '0.00' : t;
}
// The currency sign sits against the figure ($18,000); a currency written in letters gets a space (EUR 18,000).
// Whole units. An amount above zero that would round to 0 is "under $1", by the same rule as every other figure.
// The value of one unit (one lead, one session): cents under 100, whole units from there. Never 0 for an amount above zero.
function fmtMoneyEach(v, cur) {
  var c = (cur == null ? '$' : cur), a = Math.abs(v), sign = c + (/[A-Za-z]$/.test(c) ? ' ' : '');
  if (a >= 100 || a === 0) return fmtMoney(v, cur);
  if (Number(a.toFixed(2)) === 0) return 'under ' + sign + '0.01';
  return (v < 0 ? '-' : '') + sign + a.toFixed(2);
}
function fmtMoney(v, cur) {
  var c = (cur == null ? '$' : cur), a = Math.abs(v), sign = c + (/[A-Za-z]$/.test(c) ? ' ' : '');
  if (a > 0 && Math.round(a) === 0) return 'under ' + sign + '1';
  return (v < 0 ? '-' : '') + sign + Math.round(a).toLocaleString('en-US');
}

// The inverse of the standard normal distribution (Acklam's algorithm), as in AAJ's A/B Test
// Significance Calculator, so a test sized here is the size that calculator gives.
function invNorm(p) {
  var a = [-39.6968302866538, 220.946098424521, -275.928510446969, 138.357751867269, -30.6647980661472, 2.50662827745924];
  var b = [-54.4760987982241, 161.585836858041, -155.698979859887, 66.8013118877197, -13.2806815528857];
  var c = [-0.00778489400243029, -0.322396458041136, -2.40075827716184, -2.54973253934373, 4.37466414146497, 2.93816398269878];
  var d = [0.00778469570904146, 0.32246712907004, 2.445134137143, 3.75440866190742];
  var pl = 0.02425, q, r;
  if (p < pl) { q = Math.sqrt(-2 * Math.log(p)); return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
  if (p <= 1 - pl) { q = p - 0.5; r = q * q; return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1); }
  q = Math.sqrt(-2 * Math.log(1 - p));
  return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
}
// A 50/50 test to tell rate p1 (this period) from p2 (the baseline), p1 below p2: the people in each
// version, two-proportion sample size without a continuity correction (Fleiss, Levin and Paik, ch. 4).
function testSize(p1, p2) {
  var zA = invNorm(1 - (1 - CONFIRM.confidence) / 2), zB = invNorm(CONFIRM.power), pbar = (p1 + p2) / 2;
  var n = Math.pow(zA * Math.sqrt(2 * pbar * (1 - pbar)) + zB * Math.sqrt(p1 * (1 - p1) + p2 * (1 - p2)), 2) / Math.pow(p2 - p1, 2);
  return isFinite(n) ? Math.ceil(n) : null;
}
// The normal distribution, log-gamma and chi-square tail of AAJ's A/B Test Significance Calculator
// (src/lib/abTestMath.ts on aajconsult.com), so a test read here gets the p-values that page printed:
// erf by Abramowitz and Stegun 7.1.26, log-gamma by Lanczos (g = 7, nine coefficients), and the upper
// incomplete gamma by its series (A&S 6.5.29) below a + 1 and its continued fraction (A&S 6.5.31) above.
function erf(x) {
  var s = x < 0 ? -1 : 1;
  x = Math.abs(x);
  var t = 1 / (1 + 0.3275911 * x);
  var y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return s * y;
}
function normCdf(z) { return 0.5 * (1 + erf(z / Math.SQRT2)); }
function lgamma(x) {
  var g = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313,
    -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - lgamma(1 - x);
  x -= 1;
  var a = g[0], t = x + 7.5;
  for (var i = 1; i < 9; i++) a += g[i] / (x + i);
  return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a);
}
function gammaQ(a, x) {
  if (x <= 0) return 1;
  var lead = Math.exp(-x + a * Math.log(x) - lgamma(a));
  if (x < a + 1) {
    var sum = 1 / a, del = sum, ap = a;
    for (var n = 0; n < 1000; n++) { ap += 1; del *= x / ap; sum += del; if (Math.abs(del) < Math.abs(sum) * 1e-16) break; }
    return 1 - sum * lead;
  }
  var tiny = 1e-300, b = x + 1 - a, c = 1 / tiny, d = 1 / b, h = d;
  for (var i = 1; i <= 1000; i++) {
    var an = -i * (i - a);
    b += 2;
    d = an * d + b; if (Math.abs(d) < tiny) d = tiny; c = b + an / c; if (Math.abs(c) < tiny) c = tiny; d = 1 / d;
    var dl = d * c;
    h *= dl;
    if (Math.abs(dl - 1) < 1e-16) break;
  }
  return lead * h;
}
// A p-value, to four decimals. Below 0.0001 it says so: the normal distribution here is accurate to about
// 1e-7, so a smaller p-value has no more digits worth printing.
function pText(p) { return p < 0.0001 ? 'p < 0.0001' : 'p = ' + p.toFixed(4); }
// "8.1% of this period's 120,000 sessions", "2.3 times this period's 1,050 MQLs": a test's people
// against the people who reached the step this period.
function fmtShare(share) {
  if (share < 0.0001) return 'under 0.01% of';
  if (share <= 1) return fmtRate(share) + ' of';
  if (share > 1000) return 'more than 1,000 times';
  return shown(share, 1).text + ' times';
}
// How to read the one-point figures, in AAJ's view, with the two ends of this funnel as the example.
function pointView(out) {
  var ts = out.transitions.filter(function (t) { return t.rate > 0 && t.point.lift !== null; });
  var text = 'In AAJ\'s view, what one more point is worth is not a ranking of where to act: a point is worth the most where the rate is lowest, and it is also the largest relative lift there.';
  if (ts.length > 1) {
    var lo = ts.reduce(function (a, b) { return b.rate < a.rate ? b : a; }), hi = ts.reduce(function (a, b) { return b.rate > a.rate ? b : a; });
    if (lo.rate < hi.rate) text += ' Here one point at ' + lo.fromLabel + ' to ' + lo.toLabel + ' is a ' + fmtRel(lo.point.lift).replace('+', '') + ' lift on its ' + fmtRate(lo.rate) + ', and at ' + hi.fromLabel + ' to ' + hi.toLabel + ' a ' + fmtRel(hi.point.lift).replace('+', '') + ' lift on its ' + fmtRate(hi.rate) + '.';
  }
  return text + ' The figures say what a point is worth, not how hard it is to win.';
}
function run(cfg) {
  // UNITS here is this funnel's wording, not the b2b names.
  var s = normalise(cfg), F = s.F, UNITS = F.units, revenue = s[F.revenueField];
  var st = s.stages, last = st[st.length - 1];
  st.forEach(function (x) { x.unit = UNITS[x.key]; x.one = F.ones[x.key]; });
  var out = { inputs: s, funnel: F.key, funnelLabel: F.label, revenueField: F.revenueField, period: s.period, stages: st, outcome: { key: last.key, label: last.label, unit: UNITS[last.key], one: F.ones[last.key], count: last.count },
    baseline: s.prior ? 'prior' : s.targets ? 'targets' : null,
    baselineLabel: s.prior ? (s.prior.period || 'the prior period') : s.targets ? (s.targetSource ? 'your targets (' + s.targetSource + ')' : 'your targets') : null,
    targetSource: s.targetSource, transitions: [], leak: null, firmLeak: null, volume: null, notes: [], view: [], fixes: [], tests: [], sources: SOURCES,
    rules: { Z_CRIT: Z_CRIT, MIN_COUNT: MIN_COUNT, MIN_STAGES: MIN_STAGES, MAX_COUNT: MAX_COUNT, MAX_REVENUE: MAX_REVENUE } };

  var rates = [];
  for (var i = 1; i < st.length; i++) rates.push(st[i].count / st[i - 1].count);
  st.forEach(function (x, j) { if (s.prior) x.priorCount = s.prior.stages[j].count; });

  for (i = 1; i < st.length; i++) {
    var a = st[i - 1], b = st[i], k = transitionKey(a.key, b.key), r = rates[i - 1];
    var t = { key: k, from: a.key, to: b.key, fromLabel: a.label, toLabel: b.label, fromCount: a.count, toCount: b.count, rate: r,
      baselineRate: null, changePts: null, changeRel: null, status: 'no-baseline', lost: null, revenueLost: null, profitLost: null, noise: null, rank: null, confirm: null };
    if (s.prior) {
      var pa = s.prior.stages[i - 1].count, pb = s.prior.stages[i].count;
      t.baselineRate = pb / pa; t.baselineFrom = pa; t.baselineTo = pb;
      t.noise = noiseVsPrior(b.count, a.count, pb, pa);
    } else if (s.targets && s.targets[k] != null) {
      t.baselineRate = s.targets[k];
      t.noise = noiseVsTarget(b.count, a.count, t.baselineRate);
    }
    if (t.baselineRate !== null) {
      // The noise in a difference is rounded off; a real difference too small to survive that is kept as it is,
      // so two rates that differ never show a change of zero.
      var diff = r - t.baselineRate;
      t.changePts = tidy(diff) || diff;
      t.changeRel = t.baselineRate > 0 ? (tidy(diff / t.baselineRate) || diff / t.baselineRate) : null;
      if (r >= t.baselineRate) { t.status = 'holding'; t.lost = 0; }
      else {
        // The last stage with this one stage at baseline and every other stage as it is now, minus what it
        // was. With every other rate held, that is the last stage times (baseline - rate) / rate; for a
        // stage that converted none, it is the stage's own count times the baseline. Written this way
        // the figure does not come from subtracting two large, nearly equal numbers.
        var laterNone = false;
        for (var j = 0; j < rates.length; j++) if (j !== i - 1 && rates[j] === 0) laterNone = true;
        // Below baseline but costing nothing: a later stage converted none, so no rate here changes the outcome.
        if (laterNone) { t.status = 'below-no-effect'; t.lost = 0; }
        else { t.status = 'leaking'; var loss = r > 0 ? last.count * (t.baselineRate - r) / r : a.count * t.baselineRate; t.lost = tidy(loss) || loss; }
        if (revenue !== null) t.revenueLost = tidy(t.lost * revenue);
        if (s.margin !== null) t.profitLost = tidy(t.revenueLost * s.margin);
      }
    }
    out.transitions.push(t);
  }

  // What each stage is worth and what one more point at each step is worth. Both are arithmetic on this
  // period's counts alone, so they need no baseline. Neither is ranked and neither names a leak: a point is
  // always worth the most where the rate is lowest, which is the top of the funnel whether or not anything
  // is wrong there. The relative lift a point stands for is given beside it for that reason.
  st.forEach(function (x) {
    x.reach = x.count > 0 ? last.count / x.count : null;                       // the share of this stage that reached the last one
    x.perOutcome = last.count > 0 ? tidy(x.count / last.count) : null;         // how many of this stage one of the last stage takes
    // A value too small to survive the rounding is kept as it is: one session can be worth a millionth of a cent.
    var each = revenue !== null && x.count > 0 ? revenue * last.count / x.count : null;
    x.valueEach = each === null ? null : tidy(each) || each;
    x.profitEach = s.margin !== null && each !== null ? tidy(each * s.margin) || each * s.margin : null;
  });
  out.transitions.forEach(function (t) {
    var r = t.rate, pts = r <= 0.99 ? 0.01 : 1 - r;   // a rate above 99% can only rise to 100%
    // Only the last stage can be 0. Then every earlier step gains 0 (the last stage is 0), and the last step,
    // at 0%, gains its own stage times the point.
    var gain = r > 0 ? last.count * pts / r : t.fromCount * pts;
    t.point = { points: tidy(pts), to: Math.min(1, r + pts), lift: r > 0 ? tidy(pts / r) : null, gain: tidy(gain) || gain,
      revenue: revenue !== null ? tidy(gain * revenue) : null, profit: s.margin !== null ? tidy(gain * revenue * s.margin) : null };
  });
  // The same for volume: 10% more at the top, at this period's rates, is 10% more at the bottom.
  out.volumeLift = { share: 0.1, gain: tidy(last.count * 0.1), revenue: revenue !== null ? tidy(last.count * 0.1 * revenue) : null, profit: s.margin !== null ? tidy(last.count * 0.1 * revenue * s.margin) : null };

  if (!out.baseline) {
    out.verdict = { level: 'no-baseline', headline: 'No leak named', text: 'No leak can be named without a baseline. Raw drop-off cannot name one: each stage\'s rate has its own scale, and a 10% relative lift at any stage gives the same 10% more ' + UNITS[last.key] + '. Add last period\'s counts ("prior") or your target rates ("targets") to see which stage cost you ' + UNITS[last.key] + '.' };
    out.view.push(pointView(out));
    out.fixes = orderFixes(out, s, F);
    out.tests = orderTests(out, s, F);
    return out;
  }

  var judged = out.transitions.filter(function (t) { return t.status !== 'no-baseline'; });
  var leaking = judged.filter(function (t) { return t.status === 'leaking'; });
  // Rank by what each shortfall cost in the last stage; ties go to the earlier stage.
  leaking.sort(function (x, y) { return y.lost - x.lost || F.transitionKeys.indexOf(x.key) - F.transitionKeys.indexOf(y.key); });
  leaking.forEach(function (t, n) {
    t.rank = n + 1;
    var per = testSize(t.rate, t.baselineRate);
    t.confirm = per === null ? null : { perVersion: per, total: per * 2, share: tidy(per * 2 / t.fromCount) || per * 2 / t.fromCount, confidence: CONFIRM.confidence, power: CONFIRM.power };
  });
  var unit = UNITS[last.key];
  if (s.targets) {
    // A built-in funnel names a step by its key, as "targets" spells it; a funnel with your own stages, by its names.
    var missing = out.transitions.filter(function (t) { return t.status === 'no-baseline'; }).map(function (t) { return F.custom ? t.fromLabel + ' to ' + t.toLabel : t.key; });
    if (missing.length) out.notes.push('No target for ' + missing.join(', ') + ': ' + (missing.length > 1 ? 'those stages are' : 'that stage is') + ' shown but not judged, so ' + (missing.length > 1 ? 'they' : 'it') + ' cannot be named as the leak.');
  }

  if (s.prior) {
    var top = st[0], pTop = s.prior.stages[0].count;
    var atCurrent = 1; rates.forEach(function (x) { atCurrent *= x; });
    out.volume = { key: top.key, label: top.label, count: top.count, priorCount: pTop, changeRel: pTop > 0 ? tidy(top.count / pTop - 1) : null,
      effect: tidy((top.count - pTop) * atCurrent) };
    if (top.count < pTop) out.notes.push(top.label + ' fell from ' + fmtCount(pTop) + ' to ' + fmtCount(top.count) + ': at this period\'s rates that is ' + fmtCount(-out.volume.effect) + ' fewer ' + (fmtCount(-out.volume.effect) === '1' ? out.outcome.one : unit) + '. That is volume, not conversion, so it is not ranked as a leak.');
  }

  var below = judged.filter(function (t) { return t.status === 'below-no-effect'; });
  if (!leaking.length && below.length) {
    out.verdict = { level: 'no-effect', headline: 'No leak ranked', text: below.map(function (t) { return t.fromLabel + ' to ' + t.toLabel; }).join(', ') + (below.length > 1 ? ' are' : ' is') + ' below baseline, but a later stage converted none, so raising ' + (below.length > 1 ? 'them' : 'it') + ' alone would add no ' + unit + '. Look at the stage that converted none first.' };
  } else if (!leaking.length) {
    out.verdict = { level: 'holding', headline: 'No leak', text: 'Every stage you gave a baseline for is at or above ' + out.baselineLabel + '.' };
  } else {
    var L = leaking[0];
    out.leak = L.key;
    var firm = leaking.filter(function (t) { return t.noise && t.noise.verdict === 'clear'; })[0] || null;
    out.firmLeak = firm ? firm.key : null;
    var money = L.revenueLost === null ? '' : L.profitLost === null ? ' (' + fmtMoney(L.revenueLost, s.currency) + ')'
      : ' (' + fmtMoney(L.revenueLost, s.currency) + ' of revenue, ' + fmtMoney(L.profitLost, s.currency) + ' of profit)';
    var pair = fmtRates(L.rate, L.baselineRate), lostText = fmtCount(L.lost);
    var against = s.prior ? pair.base + ' in ' + out.baselineLabel : 'your target of ' + pair.base + (s.targetSource ? ' (' + s.targetSource + ')' : '');
    var txt = L.fromLabel + ' to ' + L.toLabel + ' converted at ' + pair.rate + ' against ' + against + '. At the baseline rate, with every other stage as it is, this period would have had ' + lostText + ' more ' + (lostText === '1' ? out.outcome.one : unit) + money + '.';
    if (L.noise.verdict === 'may-be-noise') {
      txt += ' The change may be noise (' + (L.noise.reason === 'too-few' ? 'too few to test' : 'not significant at 95%') + '): confirm it next period before acting.';
      if (firm) txt += ' The largest shortfall that clears the noise check is ' + firm.fromLabel + ' to ' + firm.toLabel + ' (' + fmtUnits(firm.lost, out.outcome) + ').';
    }
    out.verdict = { level: L.noise.verdict === 'clear' ? 'leak' : 'leak-may-be-noise', headline: 'Leak: ' + L.fromLabel + ' to ' + L.toLabel, text: txt };
    if (leaking.length > 1) out.notes.push('Each stage\'s figure holds the other stages at this period\'s rates, so the figures do not add up to the total change.');
  }
  // The advice follows the noise check: a leak that may be noise is confirmed before it is fixed.
  if (out.leak) {
    var named = out.transitions.filter(function (t) { return t.key === out.leak; })[0], firmT = out.firmLeak ? out.transitions.filter(function (t) { return t.key === out.firmLeak; })[0] : null;
    var why = 'more volume through a stage that is below baseline buys fewer ' + unit + ' per unit of spend than it did at baseline.';
    if (out.firmLeak === out.leak) out.view.push('In AAJ\'s view, fix the named leak before adding volume at the top: ' + why);
    else if (firmT) out.view.push('In AAJ\'s view, start with ' + firmT.fromLabel + ' to ' + firmT.toLabel + ', the shortfall that clears the noise check, and confirm ' + named.fromLabel + ' to ' + named.toLabel + ' next period. Fix a confirmed shortfall before adding volume at the top: ' + why);
    else out.view.push('In AAJ\'s view, confirm the named leak next period before spending on a fix: one period of counts cannot yet tell it from chance. If it holds, fix it before adding volume at the top: ' + why);
  }
  out.view.push(pointView(out));
  out.view.push(s.prior
    ? 'The noise check uses 95% (two-sided) and needs at least ' + MIN_COUNT + ' conversions and ' + MIN_COUNT + ' non-conversions in each period; those cut-offs are AAJ\'s choice.'
    : 'The noise check uses 95% (two-sided) and needs the stage count times the target, and times one minus the target, to be at least ' + MIN_COUNT + ' (NIST 7.2.4); the 95% level is AAJ\'s choice.');
  out.fixes = orderFixes(out, s, F);
  out.tests = orderTests(out, s, F);
  return out;
}
// The fixes in one order: steps that lost the most first (their rank), then every other step in funnel
// order; within a step, the order they were given. Each fix carries its step's shortfall, which is what
// the step lost against the baseline, not what the fix will win back.
function orderFixes(out, s, F) {
  var byKey = {};
  out.transitions.forEach(function (t) { byKey[t.key] = t; });
  var place = function (t) { return t.status === 'leaking' ? t.rank : 1000 + F.transitionKeys.indexOf(t.key); };
  return s.fixes.map(function (f, i) { return { f: f, i: i, t: byKey[f.step] }; })
    .sort(function (x, y) { return place(x.t) - place(y.t) || x.i - y.i; })
    .map(function (x, n) {
      return { rank: n + 1, step: x.f.step, fromLabel: x.t.fromLabel, toLabel: x.t.toLabel, status: x.t.status, lost: x.t.lost, stepRank: x.t.rank, fix: x.f.fix, source: x.f.source, test: null };
    });
}
// The tests, read, in the fixes' order: steps that lost the most first, then every other step in funnel
// order; within a step, the order given. A test of a fix is joined to that fix (its "fixRank", and the
// fix's "test", the test's number), the first fix of the same step written the same way.
function orderTests(out, s, F) {
  var byKey = {};
  out.transitions.forEach(function (t) { byKey[t.key] = t; });
  var place = function (t) { return t.status === 'leaking' ? t.rank : 1000 + F.transitionKeys.indexOf(t.key); };
  var tests = s.tests.map(function (x, i) { return { x: x, i: i, t: byKey[x.step] }; })
    .sort(function (a, b) { return place(a.t) - place(b.t) || a.i - b.i; })
    .map(function (a, n) { var r = readTest(a.x, a.t); r.n = n + 1; return r; });
  tests.forEach(function (r) {
    if (r.fix === null) return;
    var f = out.fixes.filter(function (f) { return f.step === r.step && f.fix === r.fix && f.test === null; })[0];
    if (f) { f.test = r.n; r.fixRank = f.rank; }
  });
  return tests;
}
// One test, read as the calculator reads it, with AAJ's two rules (the planned size, the 5-count minimum).
function readTest(x, t) {
  var c = x.control, v = x.variant, pc = c.conversions / c.visitors, pv = v.conversions / v.visitors;
  // The pooled z and two-sided p, in the calculator's order of operations.
  var pp = (c.conversions + v.conversions) / (c.visitors + v.visitors);
  var se = Math.sqrt(pp * (1 - pp) * (1 / c.visitors + 1 / v.visitors));
  var z = se > 0 ? (pv - pc) / se : 0;
  var p = Math.min(Math.max(2 * (1 - normCdf(Math.abs(z))), 0), 1);
  // The sample ratio against the planned 50/50 split: a chi-square test with one degree of freedom.
  var total = c.visitors + v.visitors, e = total * 50 / 100;
  var chi = 0 + (c.visitors - e) * (c.visitors - e) / e + (v.visitors - e) * (v.visitors - e) / e;
  var splitP = gammaQ(0.5, chi / 2);
  var planned = t.confirm && t.confirm.perVersion <= MAX_COUNT ? t.confirm.perVersion : null, least = Math.min(c.visitors, v.visitors);
  var change = pv - pc, lift = pc > 0 ? (pv - pc) / pc : null;
  var r = { n: null, step: x.step, fix: x.fix, fixRank: null, fromLabel: t.fromLabel, toLabel: t.toLabel, stepStatus: t.status, stepRank: t.rank,
    control: { visitors: c.visitors, conversions: c.conversions, rate: pc }, variant: { visitors: v.visitors, conversions: v.conversions, rate: pv },
    change: tidy(change) || change, lift: lift === null ? null : tidy(lift) || lift, z: tidy(z), p: p, confidence: CONFIRM.confidence,
    planned: planned, reached: planned === null ? null : least >= planned,
    split: { planned: [50, 50], chiSquare: tidy(chi), p: splitP, mismatch: splitP < SPLIT_P, threshold: SPLIT_P },
    status: null, label: null, text: null };
  var pair = fmtRates(pv, pc);
  var versions = 'the new version converted at ' + pair.rate + ' against ' + pair.base + ' for the current one' + (lift === null ? '' : ' (' + fmtRel(r.lift) + ')') + ', ' + pText(p);
  var unsized = t.status === 'leaking' ? 'The difference this step is short by is too small to size a test for, so the test is read at the size it has.'
    : 'The report sized no test for this step (' + (t.status === 'holding' ? 'it is at or above its baseline' : t.status === 'below-no-effect' ? 'a later stage converted none' : 'it has no baseline') + '), so the test is read at the size it has.';
  if (r.split.mismatch) {
    r.status = 'split-mismatch';
    r.text = 'Check the split first: ' + fmtCount(c.visitors) + ' and ' + fmtCount(v.visitors) + ' visitors against a planned 50/50 (' + pText(splitP) + '; a mismatch is flagged below ' + SPLIT_P + '). Find the cause, such as redirects, bots or tracking, before reading the result.';
  } else if (Math.min(c.conversions, c.visitors - c.conversions, v.conversions, v.visitors - v.conversions) < MIN_COUNT) {
    r.status = 'too-few';
    r.text = 'Not yet read: each version needs at least ' + MIN_COUNT + ' conversions and ' + MIN_COUNT + ' visitors who did not convert.' + (planned !== null && least < planned ? ' The smaller version has ' + fmtCount(least) + ' of the ' + fmtCount(planned) + ' people the report sized for this step.' : '');
  } else if (planned !== null && least < planned) {
    r.status = 'running';
    r.text = 'Not yet read: the smaller version has ' + fmtCount(least) + ' of the ' + fmtCount(planned) + ' people the report sized for this step. Read it then: stopping a test early on a good p-value finds wins that are not there.';
  } else if (p < 1 - CONFIRM.confidence) {
    r.status = change > 0 ? 'won' : 'lost';
    r.text = (change > 0 ? 'Won: ' : 'Lost: ') + versions + (planned !== null ? ', at the planned size.' : '.') + (change > 0 ? '' : ' Keep the current version.') + (planned === null ? ' ' + unsized : '');
  } else {
    r.status = 'no-difference';
    r.text = planned !== null
      ? 'No clear difference at the planned size: ' + versions + '. The fix did not win back the whole shortfall. A smaller gain may still be there, and only a bigger test could show it.'
      : 'No clear difference: ' + versions + '. ' + unsized;
  }
  r.label = TEST_LABELS[r.status];
  return r;
}
/* aaj:core:end */

/* ─────────────────────────── counts from CRM contacts ─────────────────────────── */
// Outside the core: the free tool reads a CRM file its own way; this is the same cohort method for
// an agent that reads the CRM live. It turns { contacts, dates, priorDates } into the stage counts
// the core takes, so run() and its checks are unchanged.
const CONTACT_STAGES = STAGE_KEYS.filter((k) => k !== 'sessions');
const CONTACT_FIELDS = ['contacts', 'dates', 'priorDates', 'sessions', 'priorSessions', 'period', 'revenuePerWin', 'margin', 'currency', 'targets', 'targetSource', 'funnel', 'fixes', 'tests'];
// Epoch milliseconds are read between 1973 and 2100. A smaller number is epoch seconds or a date written
// as a number (20260703), and a larger one is microseconds; read as milliseconds each would be a wrong date.
const EPOCH_MS_MIN = 1e11, EPOCH_MS_MAX = Date.UTC(2100, 0, 1);

function validYmd(y, mo, d) { return mo >= 1 && mo <= 12 && d >= 1 && d <= new Date(Date.UTC(y, mo, 0)).getUTCDate(); }
// -> "YYYY-MM-DD", "" for empty, or null if it cannot be read.
function toDay(v) {
  if (v === null || v === undefined || v === '') return '';
  if (typeof v === 'number' || (typeof v === 'string' && /^\d{11,14}$/.test(v.trim()))) {
    const n = Number(v);
    if (!isFinite(n) || n < EPOCH_MS_MIN || n >= EPOCH_MS_MAX || Math.floor(n) !== n) return null;
    const d = new Date(n);
    return isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
  }
  if (typeof v !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/.exec(v.trim());
  return m && validYmd(+m[1], +m[2], +m[3]) ? m[1] + '-' + m[2] + '-' + m[3] : null;
}
function readRange(r, name) {
  if (!r || typeof r !== 'object' || Array.isArray(r)) throw inputError('"' + name + '" must be {"from": "YYYY-MM-DD", "to": "YYYY-MM-DD"}.');
  Object.keys(r).forEach((k) => { if (k !== 'from' && k !== 'to') throw inputError(name + ': unknown field "' + k + '".', 'Allowed: from, to.'); });
  const ymd = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && toDay(v)) || null;
  const from = ymd(r.from), to = ymd(r.to);
  if (!from || !to) throw inputError(name + ': "from" and "to" must be dates written YYYY-MM-DD (got ' + show(r.from) + ' and ' + show(r.to) + ').');
  if (from > to) throw inputError(name + ' ends before it starts (' + from + ' to ' + to + ').');
  return { from, to };
}
function fromContacts(cfg) {
  if (cfg.funnel != null && cfg.funnel !== 'b2b') throw inputError('"contacts" works with the b2b funnel only (got "funnel": ' + show(cfg.funnel) + ').', 'For the ecommerce and app funnels, give the stage counts.');
  STAGE_KEYS.concat(['prior']).forEach((k) => {
    if (k !== 'sessions' && cfg[k] != null) throw inputError('Give "contacts" or the stage counts, not both (got "' + k + '").', 'With contacts the engine counts the stages. Sessions are the exception: give "sessions" and "priorSessions".');
  });
  checkFields(cfg, CONTACT_FIELDS, '');
  if (!Array.isArray(cfg.contacts) || !cfg.contacts.length) throw inputError('"contacts" must be a list with at least one contact.');
  if (cfg.dates == null) throw inputError('"contacts" needs "dates": {"from", "to"}, the period to count.');
  const now = readRange(cfg.dates, 'dates'), prior = cfg.priorDates != null ? readRange(cfg.priorDates, 'priorDates') : null;
  if (prior && prior.to >= now.from) throw inputError('"priorDates" must end before "dates" starts (' + prior.to + ' is not before ' + now.from + ').');
  if (cfg.priorSessions != null && !prior) throw inputError('"priorSessions" needs "priorDates".');
  if (prior && (cfg.sessions != null) !== (cfg.priorSessions != null)) throw inputError('Give sessions for both periods ("sessions" and "priorSessions") or for neither.');

  const seen = {}, people = [];
  let empty = 0;
  cfg.contacts.forEach((c, i) => {
    const where = 'contacts[' + i + ']';
    if (!c || typeof c !== 'object' || Array.isArray(c)) throw inputError(where + ' must be an object of stage dates, such as {"leads": "2026-07-03"}.');
    const days = {};
    Object.keys(c).forEach((k) => {
      if (CONTACT_STAGES.indexOf(k) < 0) throw inputError(where + ': unknown stage "' + k + '".', 'Stages: ' + CONTACT_STAGES.join(', ') + '.');
      seen[k] = true;
      const d = toDay(c[k]);
      if (d === null) {
        const n = typeof c[k] === 'number' || (typeof c[k] === 'string' && /^\d+$/.test(c[k].trim())) ? Number(c[k]) : NaN;
        throw inputError(where + '.' + k + ' is not a date this engine reads (got ' + show(c[k]) + ').',
          n >= 0 && n < EPOCH_MS_MIN ? 'A number is read as epoch milliseconds, and this one is too small to be that. If it is epoch seconds, multiply it by 1,000; if it is a date written as a number, write it as YYYY-MM-DD.'
            : n >= EPOCH_MS_MAX ? 'A number is read as epoch milliseconds, and this one is past the year 2100. If it is microseconds, divide it by 1,000.'
              : 'Use YYYY-MM-DD, an ISO date-time, or epoch milliseconds.');
      }
      if (d) days[k] = d;
    });
    if (Object.keys(days).length) people.push(days); else empty++;
  });
  const keys = CONTACT_STAGES.filter((k) => seen[k]);
  if (!people.length) throw inputError('No contact has a stage date.');
  const inPeriod = { now: 0, prior: 0 };
  const cohort = (p, name) => {
    const out = {}; keys.forEach((k) => { out[k] = 0; });
    people.forEach((c) => {
      const first = keys.map((k) => c[k]).filter(Boolean).sort()[0];
      if (first < p.from || first > p.to) return;
      inPeriod[name]++;
      keys.forEach((k, i) => {
        for (let j = i; j < keys.length; j++) if (c[keys[j]] && c[keys[j]] <= p.to) { out[k]++; break; }
      });
    });
    return out;
  };
  const out = Object.assign({ period: cfg.period != null ? cfg.period : now.from + ' to ' + now.to }, cohort(now, 'now'));
  if (!inPeriod.now) throw inputError('No contact\'s first stage date falls in "dates" (' + now.from + ' to ' + now.to + ').', 'Read ' + people.length.toLocaleString('en-US') + ' contact' + (people.length === 1 ? '' : 's') + ' with stage dates, the first on ' + people.map((c) => keys.map((k) => c[k]).filter(Boolean).sort()[0]).sort()[0] + ' and the last on ' + people.map((c) => keys.map((k) => c[k]).filter(Boolean).sort()[0]).sort().pop() + '. Check the period, and that dates are YYYY-MM-DD or epoch milliseconds.');
  if (cfg.sessions != null) out.sessions = cfg.sessions;
  ['revenuePerWin', 'margin', 'currency', 'targets', 'targetSource', 'funnel', 'fixes', 'tests'].forEach((k) => { if (cfg[k] != null) out[k] = cfg[k]; });
  if (prior) {
    out.prior = Object.assign({ period: prior.from + ' to ' + prior.to }, cohort(prior, 'prior'));
    if (!inPeriod.prior) throw inputError('No contact\'s first stage date falls in "priorDates" (' + prior.from + ' to ' + prior.to + ').', 'Leave "priorDates" out to see this period\'s rates alone, or give target rates as the baseline.');
    if (cfg.priorSessions != null) out.prior.sessions = cfg.priorSessions;
  }
  // Who was counted: a contact whose first stage date is in neither period is read but not counted.
  const n = (v) => v.toLocaleString('en-US'), outside = people.length - inPeriod.now - inPeriod.prior;
  const note = 'Read ' + n(people.length) + ' contact' + (people.length === 1 ? '' : 's') + ' with stage dates' + (empty ? ' (' + n(empty) + ' with none left out)' : '') + ': ' +
    n(inPeriod.now) + ' in this period' + (prior ? ', ' + n(inPeriod.prior) + ' in the prior period' : '') + (outside ? ', and ' + n(outside) + ' in ' + (prior ? 'neither' : 'another period') + ', not counted' : '') +
    '. A contact belongs to a period if its first stage date falls in it, and counts for a stage if it entered that stage or a later one by the period\'s last day.';
  return { cfg: out, note, contacts: people.length, empty, counted: { now: inPeriod.now, prior: prior ? inPeriod.prior : null, outside } };
}

/* ─────────────────────────── render ─────────────────────────── */
function render(r) {
  const cur = r.inputs.currency;
  const unit = r.outcome.unit;
  const L = [];
  L.push('Funnel leak finder' + (r.period ? ': ' + r.period : ''));
  L.push('═'.repeat(58));
  L.push(r.baseline ? 'Baseline: ' + r.baselineLabel : 'Baseline: none');
  L.push('');
  L.push('Stages');
  // Columns are as wide as the longest name and figure, and no narrower than they were for the B2B funnel.
  const labelW = Math.max(16, ...r.stages.map((s) => s.label.length + 1));
  const countW = Math.max(9, ...r.stages.map((s) => fmtCount(s.count).length));
  r.stages.forEach((s) => L.push('  ' + (s.label + ':').padEnd(labelW) + ' ' + fmtCount(s.count).padStart(countW) + (s.priorCount != null ? '   (prior ' + fmtCount(s.priorCount) + ')' : '')));
  L.push('');
  L.push('Transitions');
  const nameW = Math.max(26, ...r.transitions.map((t) => (t.fromLabel + ' -> ' + t.toLabel).length));
  r.transitions.forEach((t) => {
    const name = (t.fromLabel + ' -> ' + t.toLabel).padEnd(nameW);
    if (t.status === 'no-baseline') { L.push('  ' + name + ' ' + fmtRate(t.rate).padStart(7) + '   no baseline'); return; }
    const z = t.noise.reason === 'too-few' ? 'too few to test' : 'z ' + fmtZ(t.noise.z) + (t.noise.verdict === 'clear' || t.status === 'holding' ? '' : ', may be noise');
    const pair = fmtRates(t.rate, t.baselineRate);
    L.push('  ' + name + ' ' + pair.rate.padStart(7) + ' vs ' + pair.base.padStart(7) + '  ' + fmtPts(t.changePts) + ' (' + fmtRel(t.changeRel) + ')');
    if (t.status === 'holding') L.push('      holding' + ' [' + z + ']');
    else if (t.status === 'below-no-effect') L.push('      below baseline, 0 ' + unit + ' lost: a later stage converted none [' + z + ']');
    else L.push('      ' + fmtUnits(t.lost, r.outcome) + ' lost' + (t.revenueLost !== null ? ', ' + fmtMoney(t.revenueLost, cur) : '') + (t.profitLost !== null ? ' (' + fmtMoney(t.profitLost, cur) + ' profit)' : '') + '  #' + t.rank + ' [' + z + ']');
  });
  L.push('');
  if (r.volume) L.push(r.volume.label + ' (volume, not ranked): ' + fmtCount(r.volume.count) + ' vs ' + fmtCount(r.volume.priorCount) + ' (' + fmtRel(r.volume.changeRel) + ')');
  if (r.volume) L.push('');
  L.push('Result: ' + r.verdict.headline);
  L.push('  ' + r.verdict.text);
  if (r.notes.length) { L.push(''); L.push('Notes'); r.notes.forEach((n) => L.push('  - ' + n)); }
  // The leak report: the test that would confirm a fix at each step below baseline, and the fixes in one order.
  const tests = r.transitions.filter((t) => t.confirm).sort((a, b) => a.rank - b.rank);
  if (tests.length) {
    L.push(''); L.push('Confirm a fix with a test (a 50/50 split, 95% confidence two-sided, 80% power)');
    tests.forEach((t) => {
      const pair = fmtRates(t.rate, t.baselineRate), c = t.confirm, from = r.stages.filter((x) => x.key === t.from)[0];
      // Past a trillion a version the size says only that the difference is too small to test.
      L.push('  ' + (t.fromLabel + ' -> ' + t.toLabel).padEnd(nameW) + ' ' + pair.rate.padStart(7) + ' to ' + pair.base.padStart(7) + '  ' + (c.perVersion > MAX_COUNT
        ? 'more than ' + fmtCount(MAX_COUNT) + ' per version: too small a difference for a test to confirm'
        : fmtCount(c.perVersion) + ' per version, ' + fmtCount(c.total) + ' in all: ' + fmtShare(c.share) + ' this period\'s ' + fmtUnits(t.fromCount, { unit: from.unit, one: from.one })));
    });
    L.push('  Each size tells this period\'s rate from the baseline. A fix that wins back only part of the shortfall needs a bigger test.');
  }
  if (r.fixes.length) {
    L.push(''); L.push(r.baseline ? 'Fixes, in order of what their step lost' : 'Fixes, in funnel order (no baseline, so nothing is ranked)');
    r.fixes.forEach((f) => {
      const tag = f.status === 'leaking' ? fmtUnits(f.lost, r.outcome) + ' lost, #' + f.stepRank : f.status === 'holding' ? 'holding' : f.status === 'below-no-effect' ? 'below baseline, 0 ' + unit + ' lost' : r.baseline ? 'no target' : 'no baseline';
      L.push('  ' + f.rank + '. ' + f.fromLabel + ' -> ' + f.toLabel + ' (' + tag + '): ' + f.fix + (f.source ? ' [' + f.source + ']' : '') + (f.test ? '  Test ' + f.test + ': ' + r.tests[f.test - 1].label : ''));
    });
    if (r.baseline) L.push('  A fix carries what its step lost, not what the fix will win back.');
  }
  // Did the fix work: each test, read as the A/B Test Significance Calculator reads it.
  if (r.tests.length) {
    L.push(''); L.push('Did the fix work (each test against the current version, 95% two-sided)');
    r.tests.forEach((x) => {
      L.push('  ' + x.n + '. ' + x.fromLabel + ' -> ' + x.toLabel + ': ' + (x.fix === null ? 'the change you tested' : x.fix) + (x.fixRank ? ' (fix ' + x.fixRank + ')' : ''));
      L.push('     ' + fmtCount(x.control.conversions) + ' of ' + fmtCount(x.control.visitors) + ' now, ' + fmtCount(x.variant.conversions) + ' of ' + fmtCount(x.variant.visitors) + ' with the change.');
      L.push('     ' + x.text);
    });
  }
  // What one more point is worth: not ranked, with the relative lift a point stands for beside it.
  L.push(''); L.push('What one more point is worth (this period\'s counts, every other step as it is)');
  r.transitions.forEach((t) => {
    const p = t.point, name = (t.fromLabel + ' -> ' + t.toLabel).padEnd(nameW);
    if (!(p.points > 0)) { L.push('  ' + name + ' already at 100%'); return; }
    const pair = fmtRates(t.rate, p.to);
    if (p.gain === 0) { L.push('  ' + name + ' ' + pair.rate.padStart(7) + ' to ' + pair.base.padStart(7) + '  +0 ' + unit + ': a later stage converted none'); return; }
    L.push('  ' + name + ' ' + pair.rate.padStart(7) + ' to ' + pair.base.padStart(7) + '  +' + fmtUnits(p.gain, r.outcome) + (p.revenue !== null ? ', ' + fmtMoney(p.revenue, cur) : '') + (p.profit !== null ? ' (' + fmtMoney(p.profit, cur) + ' profit)' : '') +
      (p.lift !== null ? '  [' + fmtRel(p.lift) + ' on this rate]' : ''));
  });
  L.push('  ' + (r.stages[0].label + ' +10% (volume)').padEnd(nameW) + ' '.repeat(21) + '+' + fmtUnits(r.volumeLift.gain, r.outcome) + (r.volumeLift.revenue !== null ? ', ' + fmtMoney(r.volumeLift.revenue, cur) : '') + (r.volumeLift.profit !== null ? ' (' + fmtMoney(r.volumeLift.profit, cur) + ' profit)' : ''));
  // What each stage is worth, at this period's rates. Needs at least one in the last stage.
  if (r.outcome.count > 0) {
    L.push(''); L.push('What each stage is worth (at this period\'s rates)');
    r.stages.slice(0, -1).forEach((s) => {
      const per = fmtCount(s.perOutcome);
      L.push('  ' + (s.label + ':').padEnd(labelW) + ' ' + fmtRate(s.reach).padStart(8) + ' reach ' + r.outcome.unit + ';  1 ' + r.outcome.one + ' takes ' + per + ' ' + (per === '1' ? s.one : s.unit) +
        (s.valueEach !== null ? ';  ' + fmtMoneyEach(s.valueEach, cur) + ' each' + (s.profitEach !== null ? ' (' + fmtMoneyEach(s.profitEach, cur) + ' profit)' : '') : ''));
    });
  }
  if (r.view.length) { L.push(''); L.push("AAJ'S view"); r.view.forEach((n) => L.push('  - ' + n)); }
  if (r.baseline) {
    const s = r.baseline === 'prior' ? r.sources.twoProportion : r.sources.oneProportion;
    L.push('');
    L.push('Noise check source');
    L.push('  ' + s.who + ', "' + s.title + '": ' + s.url);
  }
  if (r.tests.length) {
    L.push('');
    L.push('Test reading sources');
    L.push('  ' + r.sources.twoProportion.who + ', "' + r.sources.twoProportion.title + '" (the pooled z-test, with the p-value of AAJ\'s A/B Test Significance Calculator): ' + r.sources.twoProportion.url);
    L.push('  ' + r.sources.sampleRatio.who + ', "' + r.sources.sampleRatio.title + '": ' + r.sources.sampleRatio.url);
    L.push('  ' + r.sources.peeking.who + ', "' + r.sources.peeking.title + '": ' + r.sources.peeking.url);
  }
  if (tests.length) {
    L.push('');
    L.push('Test size source');
    L.push('  ' + r.sources.sampleSize.who + ', ' + r.sources.sampleSize.title + '. The same formula as the sizing tab of AAJ\'s A/B Test Significance Calculator.');
  }
  return L.join('\n');
}

/* ─────────────────────────── cli ─────────────────────────── */
// Example Co. is fictional; every number here is invented for the demo.
const DEMO = {
  period: 'Q3 2026', sessions: 120000, leads: 3000, mqls: 1050, sqls: 252, opps: 126, wins: 28, revenuePerWin: 18000,
  prior: { period: 'Q2 2026', sessions: 110000, leads: 2860, mqls: 1001, sqls: 320, opps: 150, wins: 36 },
  fixes: [
    { step: 'sessionsToLeads', fix: 'Put the demo form on the pricing page, above the fold', source: 'Website Conversion Audit' },
    { step: 'sessionsToLeads', fix: 'Say who the product is for in the first line of the home page', source: 'Five-Second Message Test' },
    { step: 'mqlsToSqls', fix: 'Reply to every demo request within one working hour', source: 'Lead Handoff & SLA Checker' },
  ],
};

function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log(require('fs').readFileSync(__filename, 'utf8').split('*/')[0].replace(/^#!.*\n/, '').replace(/^\/\*/, ''));
    return;
  }
  let cfg;
  if (argv.length === 0 || argv.includes('--demo')) {
    cfg = DEMO;
    console.log('(no config, so a demo: Example Co., a fictional company, with invented numbers)\n');
  } else {
    try { cfg = JSON.parse(argv[0]); }
    catch (e) { console.error('error: Invalid JSON. Run --help for the schema.\n       ' + e.message); process.exit(1); }
  }
  try {
    let note = '';
    if (cfg && typeof cfg === 'object' && !Array.isArray(cfg) && cfg.contacts !== undefined) { const c = fromContacts(cfg); cfg = c.cfg; note = c.note; }
    const text = render(run(cfg));
    console.log(note ? text + '\n\nCounted from contacts\n  ' + note : text);
  }
  catch (e) {
    if (!e.isInputError) throw e;
    console.error('error: ' + e.message);
    if (e.hint) console.error('       ' + e.hint);
    console.error('\nRun --help for the schema, or --demo for a worked example.');
    process.exit(1);
  }
}

if (require.main === module) main();

module.exports = { run, render, normalise, fromContacts, customFunnel, MAX_CUSTOM, FUNNELS, SOURCES, fmtRate, fmtRates, fmtPts, fmtRel, fmtCount, fmtUnits, fmtZ, fmtMoney, fmtMoneyEach, fmtShare, invNorm, testSize, CONFIRM, MAX_FIXES, FIX_MAX, SOURCE_MAX, MAX_TESTS, MAX_COUNT, MAX_REVENUE };
