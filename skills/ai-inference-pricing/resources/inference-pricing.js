#!/usr/bin/env node
/*
 * AAJ AI Inference Pricing: inference cost and usage pricing engine
 * Part of the "ai-inference-pricing" Agent Skill.
 *
 * Models what one paid account of an AI product costs to serve and earns, from
 * the founder's own numbers: tasks per active user, tokens per task, the model
 * prices the founder looked up (with the date they checked them), routing across
 * models, included usage and overage, the free tier, and other variable costs.
 * It returns the all-in gross margin at normal usage and under a usage spike,
 * the break-even price, the usage level where an account stops paying, and the
 * levers that move margin most. Given a list of real accounts, it applies the same
 * prices and costs to each one and shows which lose money. It contains no model
 * prices of its own.
 *
 * Usage
 *   node inference-pricing.js                    # demo (example prices, not quotes)
 *   node inference-pricing.js '<json-config>'    # your own
 *   node inference-pricing.js --help
 *
 * Config (JSON): money in one currency, per month; shares as fractions (0.7 = 70%)
 *
 *   {
 *     "today": "2026-10-10",                  // optional, for the price-staleness check
 *     "plan": {
 *       "basis": "seat" | "account",          // price is per seat or per account
 *       "price": 25,                          // per seat or per account per month (> 0)
 *       "usersPerAccount": 8,                 // seats / users on a typical paid account (default 1)
 *       "activeShare": 0.75,                  // share of those users active in a month (default 1)
 *       "includedTasks": 1500,                // tasks included per account per month; omit = unlimited
 *       "overagePrice": 0.02                  // price per task beyond the included tasks (default 0 = not billed)
 *     },
 *     "models": [                             // the prices YOU looked up; 1 or more (routing across 2-3 is typical)
 *       { "name": "Large model", "inputPerM": 4, "outputPerM": 16,  // price per million input / output tokens
 *         "share": 0.4,                       // share of token-based tasks routed here (shares sum to 1; omit for one model)
 *         "checked": "2026-09-15" }           // date you checked the price; older than 90 days is flagged
 *     ],
 *     "tasks": [                              // one row per task type
 *       { "name": "Meeting summary", "perActiveUser": 60, "inputTokens": 18000, "outputTokens": 1200 },
 *       { "name": "Transcription", "perActiveUser": 60, "costPerTask": 0.03, "checked": "2026-09-15" }
 *     ],                                      // costPerTask replaces tokens x model prices for that task
 *     "freeTier": {                           // optional
 *       "users": 4000,                        // free users
 *       "activeShare": 0.35,                  // share of them active in a month (default 1)
 *       "usageShare": 0.3,                    // a free active user's tasks as a share of a paid active user's (default 1)
 *       "capTasks": 40,                       // optional cap on tasks per free user per month
 *       "otherCostPerUser": 0,                // optional non-inference cost per free user per month
 *       "paidAccounts": 120                   // paid accounts that carry the free tier's cost
 *     },
 *     "otherCosts": {
 *       "hostingPerAccount": 6,               // hosting and other fixed cost per paid account per month
 *       "supportPct": 0.04,                   // support cost as a share of revenue
 *       "paymentPct": 0.03                    // payment fees as a share of revenue
 *     },
 *     "targetMargin": 0.7,                    // YOUR target all-in gross margin. Required; not a benchmark.
 *     "spikeMultiplier": 2.5,                 // stress test: paid usage x this (default 2)
 *     "freeTierLimit": { ... },               // optional: see FREE-TIER LIMIT below
 *     "accounts": [ ... ],                    // optional: see "Your accounts" below
 *     "pricingModels": [ ... ]                // optional: see "Pricing models" below
 *   }
 *
 * Cost to serve one unit, for the Pricing and AI Margin Lab (pricing-margin-lab): every result
 * also gives "perUnit", one seat on a seat plan or one account on an account plan:
 *   costToServe  = (inference + hosting + the free tier carried) / seats, at normal usage and at the spike
 *   usageRevenue = overage billed / seats, at normal usage and at the spike
 *   feeShare     = support + payment fees, as a share of revenue
 * so that all-in margin at a price p = 1 - feeShare - costToServe / (p + usageRevenue).
 *
 * Your accounts: the same prices and costs applied to each real paid account, one row per
 * account for one month, up to 5,000 rows:
 *
 *   "accounts": [
 *     { "name": "Acme",                       // optional label, one line
 *       "seats": 12,                          // seats the account pays for (needed on a seat plan, unless "revenue" is given)
 *       "tasks": 4200,                        // tasks the account ran in the month
 *       "tasksByType": { "Meeting summary": 900, "Follow-up email draft": 3300 },
 *                                             // optional: the same month's tasks by task type, named as in "tasks" above;
 *                                             // a type left out ran no tasks. Give it with or without "tasks": with both,
 *                                             // they must add up to "tasks"
 *       "inferenceCost": 61.4,                // optional: what the account cost you, if you measure it; replaces tasks x cost
 *       "revenue": 240 }                      // optional: what the account paid in the month; replaces plan price + overage
 *   ]
 *   Each account needs "tasks", "tasksByType" or "inferenceCost". For each one the engine works out
 *     revenue   = plan price (x seats on a seat plan) + tasks over the included amount x the overage price
 *     inference = with "tasksByType": the sum of each type's tasks x that type's cost per task above, exact;
 *                 otherwise tasks x the average cost of a task from the model above
 *     all-in    = revenue - inference - hosting - fees on revenue - the free tier carried per paid account
 *   and returns the margin across all of them, how many lose money and on what, how many miss your
 *   target, the margin of the lowest, middle and highest account, and what the heaviest tenth of
 *   accounts (by inference cost, at least one) run and pay. The tenth is AAJ's choice, not a benchmark.
 *
 * Pricing models: up to 6 other ways to charge, set beside the plan you have today. Each one bills
 * the same accounts for the same seats and tasks (or the one typical account, with no "accounts"),
 * carries the same costs, and is read at normal usage and at the spike:
 *
 *   "pricingModels": [
 *     { "name": "Per seat",  "type": "seat",    "pricePerSeat": 30 },             // unlimited usage
 *     { "name": "Flat",      "type": "flat",    "price": 200 },                   // per account, unlimited usage
 *     { "name": "Usage",     "type": "usage",   "pricePerTask": 0.05,
 *       "minimum": 20 },                                                          // optional lowest bill a month
 *     { "name": "Hybrid",    "type": "hybrid",  "basis": "seat" | "account",      // default "account"
 *       "price": 20, "includedTasks": 500,                                        // credits included; one credit = one task
 *       "includedPer": "seat" | "account",                                        // default: the same as basis
 *       "overagePrice": 0.03 },                                                   // per task beyond the included ones
 *     { "name": "Outcome",   "type": "outcome", "pricePerOutcome": 1.5,
 *       "outcomeRate": 0.4,                                                       // share of tasks that end in a billed outcome
 *       "platformFee": 50 }                                                       // optional fee per account
 *   ]
 *   bill      = fee + price per seat x seats + tasks beyond the included x price per task + tasks x outcome rate x price per outcome,
 *               and never under the minimum
 *   all-in    = bill - inference - hosting - fees on the bill - the free tier carried per paid account
 *   at spike  = the same, with tasks and inference x the spike multiplier
 *   to reach your target = every price in the model x (inference + hosting + free tier) / (revenue x (1 - fees - target))
 *   It returns each model's revenue, margin and accounts losing money at normal usage and at the spike, how many
 *   accounts would pay more or less than today with the five largest rises, and the prices that reach your target.
 *   Usage is held as it is: the engine does not guess how a new price changes what people use.
 *
 * Free-tier limit: the most usage a free tier can afford, from your own conversion
 * and the months of margin you allow it. Give it with the full config above (cost per
 * task, margin and the free tier's own figures come from the model), or on its own
 * with costPerTask and marginPerConversion:
 *
 *   { "freeTierLimit": {
 *       "conversionRate": 0.04,               // share of free sign-ups that become paid accounts (required, unless
 *                                             //   a current cap is given: see BREAK-EVEN CONVERSION)
 *       "monthsOnFree": 3,                    // average months a free user stays on the free tier (required)
 *       "marginMonths": 6,                    // YOUR choice: months of a converted user's margin you allow the free tier,
 *                                             //   separate from what you allow for acquisition (required)
 *       "costPerTask": 0.004,                 // cost of one free task (default: the model's average cost per task)
 *       "marginPerConversion": 120,           // margin a month from one converted free user, before free-tier costs
 *                                             //   (default: the model's, per seat on a seat plan)
 *       "activeShare": 0.35,                  // share of free users active in a month (default: the model's free tier, else 1)
 *       "usedShareOfCap": 1,                  // share of the cap an active free user uses (default: from the model, else 1)
 *       "otherCostPerUser": 0,                // non-inference cost per free user per month (default: the model's, else 0)
 *       "currentCap": 40                      // optional: your current cap to check (default: the model's free cap)
 *   } }
 *   conversionRate is over a free user's whole time on free, not per month.
 *
 *   Break-even conversion: with a current cap, the engine also returns the lowest conversion
 *   rate at which that cap stays inside the margin you allow:
 *     (activeShare x usedShareOfCap x currentCap x costPerTask + otherCostPerUser) x monthsOnFree
 *       / (marginPerConversion x marginMonths).
 *   Leave conversionRate out and give currentCap to get only that: the cap is already set and
 *   the question is what conversion it needs.
 *
 *   Budget per free user = conversionRate x marginPerConversion x marginMonths.
 *   Most tasks per active free user a month =
 *     (budget / monthsOnFree - otherCostPerUser) / (activeShare x usedShareOfCap x costPerTask), rounded down.
 *
 * Rules of this engine (stated so you can argue with them)
 *   - Healthy: all-in margin at normal usage meets your target AND the account
 *     still makes money at the spike. Thin: makes money, but misses the target
 *     or loses money at the spike. Underwater: loses money at normal usage.
 *   - "All-in" = revenue - inference - other variable costs - the free-tier cost
 *     each paid account carries.
 *   - The spike and the usage break-even scale paid usage only; the free tier is
 *     held at its normal usage. Model a free-tier surge by raising its inputs.
 *   - Usage beyond the included tasks is billed at the overage price; with no
 *     overage price it is treated as unbilled.
 *   - With "accounts", an account "loses on usage" when it would make money with no usage at all,
 *     and "before any usage" when hosting and the free tier alone cost more than it pays. The verdict
 *     stays the typical account's; the accounts are reported beside it and add their own checks.
 *   - With "pricingModels", no model is named the winner. The engine states which has the highest margin
 *     at normal usage and at the spike, and which leaves the fewest accounts losing money. A bill within
 *     half a cent of today's counts as unchanged.
 *   - Levers are fixed what-if moves: price +10%, 20 points of task share to the
 *     cheapest model, -20% tokens per task, -20% included tasks, -20% free usage.
 *     Ranked by the change in all-in margin per paid account.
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

// Copied verbatim into aajconsult.com/tools/ai-inference-cost-modeler. If the block
// between the core markers changes, re-copy it there; the site's verify script checks it byte for byte.
/* aaj:core:begin */
function die(msg, hint) {
  const e = new Error(msg);
  e.hint = hint;
  e.isInputError = true;
  throw e;
}

// Rules of this engine, stated where they are used so a reader can argue with them.
const STALE_DAYS = 90;     // a price not re-checked for longer is flagged: provider prices change
const DEFAULT_SPIKE = 2;   // stress test when none is given: paid usage doubles. A test, not a forecast.
const LEVER = { price: 0.10, routing: 0.20, tokens: 0.20, included: 0.20, free: 0.20 }; // size of each what-if move
const SHARE_TOL = 0.001;   // routing shares must sum to 1 within this

const str = (v) => (typeof v === 'string' ? v.trim() : '');
const has = (v) => str(v).length > 0;
const arr = (v) => (Array.isArray(v) ? v : []);
const blank = (v) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');

function num(v, label, o) {
  o = o || {};
  if (blank(v)) {
    if (o.required) die(`Give ${label}.`, o.hint);
    return o.def;
  }
  const n = typeof v === 'number' ? v : Number(String(v).trim());
  if (!Number.isFinite(n)) die(`${label} must be a number.`, o.hint);
  if (o.min !== undefined && n < o.min) die(`${label} must be ${o.min} or more.`, o.hint);
  if (o.max !== undefined && n > o.max) die(`${label} must be ${o.max} or less.`, o.hint);
  return n;
}

function parseDate(v) {
  const s = str(v);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCMonth() === m - 1 ? dt : null;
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

function normalise(cfg) {
  strictNumbers(cfg, [
    ['freeTier.users', 0, Infinity, 'a number, 0 or more'],
    ['freeTier.capTasks', 0, Infinity, 'a number, 0 or more'],
    ['freeTier.paidAccounts', 0, Infinity, 'a number, 0 or more']
  ], function (m) { die(m); });
  if (!cfg || typeof cfg !== 'object') die('Config must be a JSON object.');
  const p = cfg.plan && typeof cfg.plan === 'object' ? cfg.plan : {};
  const basis = str(p.basis || 'account').toLowerCase();
  if (basis !== 'account' && basis !== 'seat') die('"plan.basis" must be "account" or "seat".');
  const plan = {
    basis,
    price: num(p.price, 'the plan price ("plan.price")', { required: true, min: 0 }),
    users: num(p.usersPerAccount, 'users per account ("plan.usersPerAccount")', { def: 1, min: 0 }),
    activeShare: num(p.activeShare, 'the active user share ("plan.activeShare")', { def: 1, min: 0, max: 1 }),
    included: blank(p.includedTasks) ? null : num(p.includedTasks, 'included tasks ("plan.includedTasks")', { min: 0 }),
    overage: num(p.overagePrice, 'the overage price per task ("plan.overagePrice")', { def: 0, min: 0 }),
  };
  if (plan.price <= 0) die('The plan price must be more than 0.', 'Enter what one seat or one account pays per month.');
  if (plan.users <= 0) die('Users per account must be more than 0.');

  const models = arr(cfg.models).filter((m) => m && has(m.name)).map((m) => {
    const name = str(m.name);
    return {
      name,
      inputPerM: num(m.inputPerM, `the input price per million tokens for "${name}"`, { required: true, min: 0, hint: 'Use the price you looked up on the provider\'s own pricing page.' }),
      outputPerM: num(m.outputPerM, `the output price per million tokens for "${name}"`, { required: true, min: 0, hint: 'Use the price you looked up on the provider\'s own pricing page.' }),
      share: blank(m.share) ? null : num(m.share, `the routing share for "${name}"`, { min: 0, max: 1 }),
      checked: str(m.checked),
    };
  });
  const names = models.map((m) => m.name.toLowerCase());
  if (new Set(names).size !== names.length) die('Two models have the same name. Give each model a distinct name.');
  if (models.length === 1 && models[0].share === null) models[0].share = 1;
  if (models.length > 1) {
    if (models.some((m) => m.share === null)) die('With more than one model, give each a routing share ("share").', 'Shares are the fraction of token-based tasks each model handles, and sum to 1.');
    const total = models.reduce((s, m) => s + m.share, 0);
    if (Math.abs(total - 1) > SHARE_TOL) die(`Routing shares add up to ${Math.round(total * 1000) / 10}%, not 100%.`, 'Shares are the fraction of token-based tasks each model handles.');
  }

  const tasks = arr(cfg.tasks).filter((t) => t && has(t.name)).map((t) => {
    const name = str(t.name);
    const direct = !blank(t.costPerTask);
    return {
      name, direct,
      perActiveUser: num(t.perActiveUser, `tasks per active user for "${name}"`, { required: true, min: 0 }),
      costPerTask: direct ? num(t.costPerTask, `the cost per task for "${name}"`, { min: 0 }) : null,
      inputTokens: direct ? 0 : num(t.inputTokens, `input tokens per task for "${name}"`, { required: true, min: 0 }),
      outputTokens: direct ? 0 : num(t.outputTokens, `output tokens per task for "${name}"`, { required: true, min: 0 }),
      checked: str(t.checked),
    };
  });
  if (!tasks.length) die('Give at least one task type.', 'A task is one thing a user asks the product to do: a summary, a draft, an answer.');
  if (tasks.some((t) => !t.direct) && !models.length) die('Token-based tasks need at least one model with its prices.', 'Or give a direct cost per task instead of tokens.');

  let free = null;
  const f = cfg.freeTier;
  if (f && typeof f === 'object' && !blank(f.users) && Number(f.users) > 0) {
    free = {
      users: num(f.users, 'free users ("freeTier.users")', { min: 0 }),
      activeShare: num(f.activeShare, 'the free active share ("freeTier.activeShare")', { def: 1, min: 0, max: 1 }),
      usageShare: num(f.usageShare, 'free usage as a share of paid usage ("freeTier.usageShare")', { def: 1, min: 0 }),
      capTasks: blank(f.capTasks) ? null : num(f.capTasks, 'the free task cap ("freeTier.capTasks")', { min: 0 }),
      otherCostPerUser: num(f.otherCostPerUser, 'other cost per free user ("freeTier.otherCostPerUser")', { def: 0, min: 0 }),
      paidAccounts: num(f.paidAccounts, 'the number of paid accounts carrying the free tier ("freeTier.paidAccounts")', { required: true, min: 0, hint: 'The free tier\'s cost is spread across your paid accounts.' }),
    };
    if (free.paidAccounts <= 0) die('Paid accounts carrying the free tier must be more than 0.');
  }

  const o = cfg.otherCosts && typeof cfg.otherCosts === 'object' ? cfg.otherCosts : {};
  const other = {
    hostingPerAccount: num(o.hostingPerAccount, 'hosting per account ("otherCosts.hostingPerAccount")', { def: 0, min: 0 }),
    supportPct: num(o.supportPct, 'support as a share of revenue ("otherCosts.supportPct")', { def: 0, min: 0, max: 1 }),
    paymentPct: num(o.paymentPct, 'payment fees as a share of revenue ("otherCosts.paymentPct")', { def: 0, min: 0, max: 1 }),
  };
  if (other.supportPct + other.paymentPct >= 1) die('Support and payment fees together must be under 100% of revenue.');

  const targetMargin = num(cfg.targetMargin, 'your target margin ("targetMargin")', { required: true, min: 0, max: 0.99, hint: 'Your own target all-in gross margin as a fraction, e.g. 0.7 for 70%. The verdict is measured against it.' });
  const spike = num(cfg.spikeMultiplier, 'the spike multiplier ("spikeMultiplier")', { def: DEFAULT_SPIKE, min: 1 });

  const today = cfg.today !== undefined && !blank(cfg.today) ? parseDate(cfg.today) : null;
  if (cfg.today !== undefined && !blank(cfg.today) && !today) die('"today" must be a real date as YYYY-MM-DD.');

  return { plan, models, tasks, free, other, targetMargin, spike, today };
}

const BASE = { usage: 1, price: 1, tokens: 1, included: 1, free: 1, shares: null };

function taskCost(t, models, shares, tokenMult) {
  if (t.direct) return t.costPerTask;
  return models.reduce((s, m, i) => s + shares[i] * (t.inputTokens * tokenMult * m.inputPerM + t.outputTokens * tokenMult * m.outputPerM) / 1e6, 0);
}

// One paid account for one month under a set of what-if adjustments.
function scenario(n, adj) {
  const a = Object.assign({}, BASE, adj || {});
  const shares = a.shares || n.models.map((m) => m.share);
  const perTask = n.tasks.map((t) => {
    const cost = taskCost(t, n.models, shares, a.tokens);
    return { name: t.name, direct: t.direct, perActiveUser: t.perActiveUser, costPerTask: cost, costPerActiveUser: cost * t.perActiveUser };
  });
  const tasksPerUser = perTask.reduce((s, t) => s + t.perActiveUser, 0);
  const costPerUser = perTask.reduce((s, t) => s + t.costPerActiveUser, 0);
  const avgCostPerTask = tasksPerUser > 0 ? costPerUser / tasksPerUser : 0;
  const activeUsers = n.plan.users * n.plan.activeShare;
  const tasks = activeUsers * tasksPerUser * a.usage;
  const inference = activeUsers * costPerUser * a.usage;
  const price = n.plan.price * a.price;
  const base = n.plan.basis === 'seat' ? price * n.plan.users : price;
  const included = n.plan.included === null ? null : n.plan.included * a.included;
  const overageTasks = included === null ? 0 : Math.max(0, tasks - included);
  const overage = overageTasks * n.plan.overage;
  const revenue = base + overage;
  const other = n.other.hostingPerAccount + revenue * (n.other.supportPct + n.other.paymentPct);
  const contribution = revenue - inference - other;

  let free = null, freeCarry = 0;
  if (n.free) {
    const activeFree = n.free.users * n.free.activeShare;
    let perFree = tasksPerUser * n.free.usageShare;
    if (n.free.capTasks !== null) perFree = Math.min(perFree, n.free.capTasks);
    perFree *= a.free;
    const monthly = activeFree * perFree * avgCostPerTask + n.free.users * n.free.otherCostPerUser;
    freeCarry = monthly / n.free.paidAccounts;
    free = { activeUsers: activeFree, tasksPerActiveUser: perFree, monthlyCost: monthly, perPaidAccount: freeCarry };
  }
  const allIn = contribution - freeCarry;
  return {
    usage: a.usage, perTask, tasksPerUser, costPerUser, avgCostPerTask, activeUsers, tasks, inference,
    price, base, included, overageTasks, overage, revenue, other, contribution,
    margin: contribution / revenue, free, freeCarry, allIn, allInMargin: allIn / revenue,
  };
}

// The plan price at which the all-in margin hits a given level, at normal usage.
function priceFor(n, s, margin) {
  const q = n.other.supportPct + n.other.paymentPct;
  const room = 1 - q - margin;
  if (room <= 0) return { reachable: false, price: null, coveredByOverage: false };
  const revenue = (s.inference + n.other.hostingPerAccount + s.freeCarry) / room;
  const base = revenue - s.overage;
  const per = n.plan.basis === 'seat' ? n.plan.users : 1;
  return { reachable: true, price: Math.max(0, base / per), coveredByOverage: base <= 0 };
}

// The paid-usage multiple at which the all-in margin reaches zero.
function usageBreakEven(n, s) {
  const q = n.other.supportPct + n.other.paymentPct;
  const H = n.other.hostingPerAccount, F = s.freeCarry, B = s.base, o = n.plan.overage;
  const I1 = s.inference, T1 = s.tasks;
  const inc = n.plan.included;
  const m0 = B * (1 - q) - H - F;            // margin with no usage at all
  const out = (status, k) => ({ status, multiplier: k, tasksPerActiveUser: k === null ? null : k * s.tasksPerUser });
  if (m0 < 0) return out('already', 0);
  if (I1 <= 0 || T1 <= 0) return out('never', null);
  const k1 = m0 / I1;
  if (inc === null || k1 * T1 <= inc) return out('at', k1);
  const slope = o * T1 * (1 - q) - I1;       // margin change per unit of k once overage is billed
  if (slope >= 0) return out('never', null);
  return out('at', (H + F - (B - o * inc) * (1 - q)) / slope);
}

function pct(v) { return (Math.round(v * 1000) / 10) + '%'; }
function money(v) {
  const a = Math.abs(v);
  const d = a === 0 ? 2 : a < 0.01 ? 5 : a < 1 ? 4 : 2;
  const parts = a.toFixed(d).split('.');
  // An amount that rounds to zero prints $0.00000, never -$0.00000 (AAJ engine audit, Dec 13, 2026).
  const zero = !/[1-9]/.test(parts.join(''));
  return (v < 0 && !zero ? '-$' : '$') + parts[0].replace(/\B(?=(\d{3})+$)/g, ',') + (parts[1] ? '.' + parts[1] : '');
}
function times(k) { return (Math.round(k * 100) / 100) + 'x'; }
// A share that is a minimum to reach, as a percentage rounded UP to two decimals, so the printed
// figure is never below the real one.
function pctUp(v) {
  if (v > 0 && v < 0.0001) return 'under 0.01%';
  return (Math.ceil(v * 10000 * (1 - 1e-12)) / 100) + '%';
}

// ---- free-tier limit: how much free usage the founder's own conversion and margin allowance can afford
const FTL_FIELDS = ['conversionRate', 'monthsOnFree', 'marginMonths', 'costPerTask', 'marginPerConversion', 'activeShare', 'usedShareOfCap', 'otherCostPerUser', 'currentCap'];
const FTL_WHATIF = [0.5, 1.5];   // AAJ's what-ifs: conversion at half and one and a half times your figure
const FTL_NO_LIMIT = 1e9;        // a cap above this many tasks a month is reported as no practical limit

function freeTierLimit(raw, model) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) die('"freeTierLimit" must be an object.');
  Object.keys(raw).forEach((k) => { if (FTL_FIELDS.indexOf(k) < 0) die(`Unknown field "freeTierLimit.${k}".`, 'Allowed: ' + FTL_FIELDS.join(', ') + '.'); });
  const m = model, mf = m && m.free ? m.free : null, seat = m && m.plan.basis === 'seat';
  // Defaults from the model: average cost per task; margin per seat on a seat plan (one free user who converts
  // is assumed to add one paid seat), else per account, before free-tier costs; and the model's own free tier.
  const dMargin = m ? (seat ? m.normal.contribution / m.plan.users : m.normal.contribution) : undefined;
  const dUsed = mf && mf.capTasks !== null && mf.capTasks > 0 ? Math.min(1, m.normal.tasksPerUser * mf.usageShare / mf.capTasks) : 1;
  const f = {
    conversion: blank(raw.conversionRate) ? null : num(raw.conversionRate, 'the free-to-paid conversion rate ("freeTierLimit.conversionRate")', { required: true, min: 0, max: 1, hint: 'The share of free sign-ups who ever become paying, over their whole time on free (not per month), as a fraction: 0.04 for 4%.' }),
    months: num(raw.monthsOnFree, 'months on the free tier ("freeTierLimit.monthsOnFree")', { required: true, min: 0, max: 120, hint: 'On average, how many months a free user stays on the free tier, whether they convert or leave.' }),
    marginMonths: num(raw.marginMonths, 'months of margin you allow the free tier ("freeTierLimit.marginMonths")', { required: true, min: 0, max: 120, hint: 'Your own choice: how many months of a new paying customer\'s margin you are willing to spend on the free tier. Keep it separate from what you allow for acquisition (CAC payback). Not a benchmark.' }),
    cpt: num(raw.costPerTask, 'the cost of one free task ("freeTierLimit.costPerTask")', { required: !m, min: 0, def: m ? m.normal.avgCostPerTask : undefined, hint: 'Your inference cost for one task a free user runs.' }),
    margin: num(raw.marginPerConversion, 'margin a month from each free user who converts ("freeTierLimit.marginPerConversion")', { required: !m, def: dMargin, hint: 'Revenue minus inference and other variable costs, per month, from one converted free user (a seat or a whole account), before free-tier costs.' }),
    active: num(raw.activeShare, 'the free active share ("freeTierLimit.activeShare")', { def: mf ? mf.activeShare : 1, min: 0, max: 1 }),
    used: num(raw.usedShareOfCap, 'the share of the cap used ("freeTierLimit.usedShareOfCap")', { def: dUsed, min: 0, max: 1 }),
    other: num(raw.otherCostPerUser, 'other cost per free user ("freeTierLimit.otherCostPerUser")', { def: mf ? mf.otherCostPerUser : 0, min: 0 }),
    current: blank(raw.currentCap) ? (mf && mf.capTasks !== null ? mf.capTasks : null) : num(raw.currentCap, 'your current cap ("freeTierLimit.currentCap")', { min: 0 }),
  };
  // The conversion rate may be left out only when there is a cap to work back from.
  if (f.conversion === null && f.current === null) die('Give the free-to-paid conversion rate ("freeTierLimit.conversionRate"), or your current cap ("freeTierLimit.currentCap").', 'With the conversion rate, the engine returns the most free usage you can afford. With only your current cap, it returns the conversion rate that cap needs. The rate is the share of free sign-ups who ever become paying, as a fraction: 0.04 for 4%.');
  if (f.conversion !== null && f.conversion <= 0) die('The conversion rate must be more than 0: with no conversions, no free usage pays back.');
  if (f.months <= 0 || f.marginMonths <= 0) die('Months on free and months of margin must be more than 0.');
  if (f.active <= 0 || f.used <= 0) die('The active share and the share of the cap used must be more than 0.');
  const from = (k, label) => (blank(raw[k]) ? label : 'entered');
  const source = {
    costPerTask: from('costPerTask', 'the model\'s average cost per task'),
    margin: from('marginPerConversion', seat ? 'the model\'s margin per seat, assuming each converted free user adds one seat' : 'the model\'s margin per account'),
    activeShare: from('activeShare', mf ? 'the model\'s free tier' : 'default'),
    usedShareOfCap: from('usedShareOfCap', dUsed < 1 ? 'the model\'s free usage against its cap' : 'default: all of it'),
    otherCostPerUser: from('otherCostPerUser', mf ? 'the model\'s free tier' : 'default'),
    currentCap: blank(raw.currentCap) ? (f.current !== null ? 'the model\'s free cap' : null) : 'entered',
  };
  const capFor = (conversion) => {
    const budget = conversion * f.margin * f.marginMonths;            // per free user, over their time on free
    let perMonth = budget / f.months - f.other;                       // left for inference each month
    if (Math.abs(perMonth) <= 1e-12 * Math.max(1, Math.abs(budget / f.months), f.other)) perMonth = 0;
    if (f.margin <= 0 || perMonth <= 0) return { budget, perMonth: Math.max(0, perMonth), cap: 0, status: 'no-room' };
    if (f.cpt === 0) return { budget, perMonth, cap: null, status: 'unlimited' };
    const x = perMonth / (f.active * f.used * f.cpt);
    if (x > FTL_NO_LIMIT) return { budget, perMonth, cap: null, status: 'unlimited' };
    const cap = Math.floor(x * (1 + 1e-12));
    return { budget, perMonth, cap, status: cap === 0 ? 'no-room' : 'capped' };
  };
  const known = f.conversion !== null;
  const base = known ? capFor(f.conversion) : { budget: null, perMonth: null, cap: null, status: 'break-even-only' };
  const out = { inputs: f, source, budgetPerFreeUser: base.budget, inferenceBudgetPerMonth: base.perMonth, cap: base.cap, status: base.status, seatPlan: !!seat,
    whatIf: !known ? [] : FTL_WHATIF.filter((k) => f.conversion * k <= 1).map((k) => { const c = capFor(f.conversion * k); return { conversionMultiplier: k, conversionRate: f.conversion * k, cap: c.cap, status: c.status }; }),
    rules: { FTL_WHATIF, FTL_NO_LIMIT } };
  if (f.current !== null) {
    const monthly = f.active * f.used * f.current * f.cpt + f.other;    // cost per free user per month at your cap
    const perSignup = monthly * f.months;                               // cost of one free sign-up over their time on free
    const perPaid = known ? perSignup / f.conversion : null;            // free-tier cost behind each converted free user
    const months = !known ? null : monthly === 0 ? 0 : f.margin > 0 ? perPaid / f.margin : null;
    // Break-even conversion: the rate at which this cap uses exactly the margin you allow. Below it, the
    // cap costs more than that. Above 100% no conversion rate can carry the cap.
    const be = monthly === 0 ? 0 : f.margin > 0 ? perSignup / (f.margin * f.marginMonths) : null;
    const beStatus = monthly === 0 ? 'no-cost' : be === null ? 'never' : be > 1 + 1e-12 ? 'out-of-reach' : 'reachable';
    out.current = { cap: f.current, costPerFreeUserMonth: monthly, costPerSignup: perSignup, costPerConversion: perPaid, marginMonths: months,
      withinTarget: known ? months !== null && months <= f.marginMonths * (1 + 1e-12) : null,
      breakEvenConversion: be, breakEvenStatus: beStatus,
      // "one paying user in every N sign-ups": the largest N that still reaches the break-even rate
      payingOneIn: beStatus === 'reachable' ? Math.floor((1 / be) * (1 + 1e-12)) : null };
  }
  if (m && m.normal.free) out.modelFree = { tasksPerActiveUser: m.normal.free.tasksPerActiveUser, perPaidAccount: m.normal.freeCarry };
  return out;
}

// ---- your accounts, one by one: the same prices and costs, applied to each real account instead of a typical one
const ACC_FIELDS = ['name', 'seats', 'tasks', 'tasksByType', 'inferenceCost', 'revenue'];
const ACC_MAX = 5000;        // accounts in one run
const ACC_TOP = 0.10;        // AAJ's choice: "the heaviest accounts" are the top tenth by inference cost, at least one
const ACC_BIG = 1e12;        // no figure for one account may be larger than this
const ACC_SHOWN = 10;        // accounts printed, worst first; the result carries all of them

function accountsRead(n, normal, raw) {
  if (!Array.isArray(raw)) die('"accounts" must be a list of your paid accounts.', 'One row per account: { "name": "Acme", "seats": 12, "tasks": 4200 }.');
  if (!raw.length) die('"accounts" is empty.', 'Give at least one account, or leave "accounts" out.');
  if (raw.length > ACC_MAX) die(`"accounts" has ${raw.length.toLocaleString('en-US')} rows; this engine reads up to ${ACC_MAX.toLocaleString('en-US')}.`, 'Give a random sample of your accounts.');
  const seat = n.plan.basis === 'seat', q = n.other.supportPct + n.other.paymentPct;
  const billsOverage = n.plan.included !== null && n.plan.overage > 0;
  const figure = (a, k, at, o) => {
    const v = a[k];
    if (v === undefined || v === null) return null;
    if (typeof v !== 'number' || !Number.isFinite(v)) die(`"${at}.${k}" must be a number (got ${JSON.stringify(v)}).`);
    if (v < 0 || (o.positive && v === 0)) die(`"${at}.${k}" must be ${o.positive ? 'more than 0' : '0 or more'} (got ${JSON.stringify(v)}).`);
    if (v > ACC_BIG) die(`"${at}.${k}" is larger than this engine takes: at most 1,000,000,000,000 (got ${JSON.stringify(v)}).`);
    if (o.whole && v !== Math.floor(v)) die(`"${at}.${k}" must be a whole number (got ${JSON.stringify(v)}).`);
    return v;
  };
  // Task types by name, for "tasksByType": matched without regard to case or spaces at either end.
  const key = (x) => x.trim().toLowerCase();
  let typeIndex = null;
  const types = () => {
    if (typeIndex) return typeIndex;
    typeIndex = new Map();
    normal.perTask.forEach((t, j) => {
      if (typeIndex.has(key(t.name))) die(`Two task types are named "${t.name}". Give each task type its own name to count an account's tasks by type.`);
      typeIndex.set(key(t.name), j);
    });
    return typeIndex;
  };
  const byTypeRead = (a, at) => {
    const v = a.tasksByType;
    if (v === undefined || v === null) return null;
    if (typeof v !== 'object' || Array.isArray(v)) die(`"${at}.tasksByType" must be an object of task type and tasks.`, `For example { "${normal.perTask[0].name}": 900 }.`);
    const keys = Object.keys(v);
    if (!keys.length) die(`"${at}.tasksByType" is empty.`, 'Give at least one task type and its tasks, or leave "tasksByType" out.');
    const counts = normal.perTask.map(() => 0), seen = normal.perTask.map(() => false), idx = types();
    let filled = 0;
    keys.forEach((k) => {
      const j = idx.get(key(k));
      if (j === undefined) die(`"${at}.tasksByType" names "${k.slice(0, 60)}", which is not one of your task types.`, 'Task types: ' + normal.perTask.map((t) => t.name).join(', ') + '.');
      if (seen[j]) die(`"${at}.tasksByType" names "${normal.perTask[j].name}" twice.`);
      seen[j] = true;
      const x = v[k];
      if (x === null || x === undefined) return;
      if (typeof x !== 'number' || !Number.isFinite(x)) die(`"${at}.tasksByType" gives "${k.slice(0, 60)}" ${JSON.stringify(x)}, not a number.`);
      if (x < 0) die(`"${at}.tasksByType" gives "${k.slice(0, 60)}" ${JSON.stringify(x)}: tasks must be 0 or more.`);
      if (x > ACC_BIG) die(`"${at}.tasksByType" gives "${k.slice(0, 60)}" more tasks than this engine takes: at most 1,000,000,000,000 (got ${JSON.stringify(x)}).`);
      counts[j] = x;
      filled++;
    });
    if (!filled) die(`"${at}.tasksByType" gives no tasks.`, 'Give at least one task type and its tasks, or leave "tasksByType" out.');
    const total = counts.reduce((s, x) => s + x, 0);
    return { counts, total, inference: counts.reduce((s, x, j) => s + x * normal.perTask[j].costPerTask, 0) };
  };
  const rows = raw.map((a, i) => {
    const at = `accounts[${i + 1}]`;
    if (!a || typeof a !== 'object' || Array.isArray(a)) die(`"${at}" must be an object with the account's figures.`, 'For example { "name": "Acme", "seats": 12, "tasks": 4200 }.');
    Object.keys(a).forEach((k) => { if (ACC_FIELDS.indexOf(k) < 0) die(`Unknown field "${at}.${k}".`, 'Allowed: ' + ACC_FIELDS.join(', ') + '.'); });
    if (a.name !== undefined && a.name !== null && (typeof a.name !== 'string' || /[\r\n\u0000-\u001f\u007f]/.test(a.name) || a.name.trim().length > 80)) die(`"${at}.name" must be one line of up to 80 characters.`);
    const name = has(a.name) ? str(a.name) : `Account ${i + 1}`;
    const seats = figure(a, 'seats', at, { positive: true, whole: true });
    const counted = figure(a, 'tasks', at, {});
    const byType = byTypeRead(a, at);
    if (byType && counted !== null && Math.abs(byType.total - counted) > 1e-9 * Math.max(1, counted)) {
      die(`"${at}.tasksByType" adds up to ${byType.total.toLocaleString('en-US', { maximumFractionDigits: 6 })} tasks, and "${at}.tasks" is ${counted.toLocaleString('en-US', { maximumFractionDigits: 6 })}.`, 'Give one of them, or make the task types add up to the tasks.');
    }
    const tasks = byType ? byType.total : counted;
    const given = figure(a, 'inferenceCost', at, {});
    const paid = figure(a, 'revenue', at, {});
    if (tasks === null && given === null) die(`"${at}" needs "tasks" or "inferenceCost".`, 'tasks: what the account ran in a month, or "tasksByType" by task type. inferenceCost: what it cost you, if you measure that per account.');
    if (paid === null && seat && seats === null) die(`"${at}" needs "seats": the plan is priced per seat.`, 'Or give "revenue", what the account paid in the month.');
    if (paid === null && billsOverage && tasks === null) die(`"${at}" needs "tasks": the plan bills usage beyond ${Math.round(n.plan.included).toLocaleString('en-US')} tasks.`, 'Or give "revenue", what the account paid in the month.');
    const base = paid !== null ? null : seat ? n.plan.price * seats : n.plan.price;
    const overageTasks = paid !== null || n.plan.included === null || tasks === null ? 0 : Math.max(0, tasks - n.plan.included);
    const overage = paid !== null ? null : overageTasks * n.plan.overage;
    const revenue = paid !== null ? paid : base + overage;
    const inference = given !== null ? given : byType ? byType.inference : tasks * normal.avgCostPerTask;
    const costedBy = given !== null ? 'measured' : byType ? 'type' : 'average';
    const other = n.other.hostingPerAccount + revenue * q;
    const allIn = revenue - inference - other - normal.freeCarry;
    const margin = revenue > 0 ? allIn / revenue : null;
    // What the account would keep with no usage at all: below zero, it loses money before it runs a task.
    const idle = (paid !== null ? paid : base) * (1 - q) - n.other.hostingPerAccount - normal.freeCarry;
    const tasksByType = byType ? normal.perTask.map((t, j) => ({ name: t.name, tasks: byType.counts[j], costPerTask: t.costPerTask, inference: byType.counts[j] * t.costPerTask })) : null;
    return { name, seats, tasks, tasksByType, revenue, revenueGiven: paid !== null, base, overage, overageTasks, inference, inferenceGiven: given !== null, costedBy, atAverage: tasks === null ? null : tasks * normal.avgCostPerTask, other, freeCarry: normal.freeCarry, allIn, margin,
      status: allIn < 0 ? 'loses' : margin !== null && margin >= n.targetMargin - 1e-9 ? 'meets' : 'under',
      losesOn: allIn >= 0 ? null : idle < 0 ? 'fixed costs' : 'usage',
      label: allIn >= 0 ? (margin !== null && margin >= n.targetMargin - 1e-9 ? 'Meets your target' : 'Under your target') : idle < 0 ? 'Loses money before any usage' : 'Loses money on usage' };
  });
  const N = rows.length, sum = (f) => rows.reduce((s, r) => s + f(r), 0);
  const totals = { revenue: sum((r) => r.revenue), inference: sum((r) => r.inference), other: sum((r) => r.other), freeCarry: sum((r) => r.freeCarry), allIn: sum((r) => r.allIn) };
  const count = (st) => rows.filter((r) => r.status === st).length;
  const losing = rows.filter((r) => r.status === 'loses');
  const margins = rows.map((r) => r.margin).filter((m) => m !== null).sort((a, b) => a - b);
  const median = !margins.length ? null : margins.length % 2 ? margins[(margins.length - 1) / 2] : (margins[margins.length / 2 - 1] + margins[margins.length / 2]) / 2;
  // The heaviest accounts: the top tenth by inference cost, at least one. Ties keep the order given.
  const k = Math.max(1, Math.ceil(N * ACC_TOP - 1e-9));
  const byCost = rows.map((r, i) => i).sort((a, b) => rows[b].inference - rows[a].inference || a - b).slice(0, k);
  const top = { count: k, inference: byCost.reduce((s, i) => s + rows[i].inference, 0), revenue: byCost.reduce((s, i) => s + rows[i].revenue, 0), allIn: byCost.reduce((s, i) => s + rows[i].allIn, 0) };
  top.inferenceShare = totals.inference > 0 ? top.inference / totals.inference : null;
  top.revenueShare = totals.revenue > 0 ? top.revenue / totals.revenue : null;
  const withTasks = rows.filter((r) => r.tasks !== null);
  const worst = rows.map((r, i) => i).sort((a, b) => rows[a].allIn - rows[b].allIn || a - b);
  const out = {
    count: N, rows, worst, totals,
    blendedMargin: totals.revenue > 0 ? totals.allIn / totals.revenue : null,
    losing: { count: losing.length, share: losing.length / N, loss: losing.reduce((s, r) => s - r.allIn, 0),
      onFixedCosts: losing.filter((r) => r.losesOn === 'fixed costs').length, onUsage: losing.filter((r) => r.losesOn === 'usage').length },
    under: { count: count('under'), share: count('under') / N },
    meets: { count: count('meets'), share: count('meets') / N },
    margin: { lowest: margins.length ? margins[0] : null, median, highest: margins.length ? margins[margins.length - 1] : null },
    heaviest: top,
    tasks: { typical: normal.tasks, mean: withTasks.length ? withTasks.reduce((s, r) => s + r.tasks, 0) / withTasks.length : null, accounts: withTasks.length },
    typicalMargin: normal.allInMargin,
    costPerTask: rows.some((r) => r.costedBy === 'average') ? normal.avgCostPerTask : null,
    rules: { ACC_TOP, ACC_MAX },
  };
  // Accounts costed by task type: their exact inference beside what the average cost of a task would give.
  const typed = rows.filter((r) => r.costedBy === 'type');
  out.costedBy = { type: typed.length, average: rows.filter((r) => r.costedBy === 'average').length, measured: rows.filter((r) => r.costedBy === 'measured').length };
  out.byType = !typed.length ? null : (() => {
    const exact = typed.reduce((s, r) => s + r.inference, 0), avg = typed.reduce((s, r) => s + r.atAverage, 0);
    const moved = typed.filter((r) => Math.abs(r.inference - r.atAverage) > 1e-9 * Math.max(1, r.atAverage));
    const flips = typed.filter((r) => r.allIn < 0 && r.allIn + r.inference - r.atAverage >= 0).length;
    return { accounts: typed.length, inference: exact, atAverage: avg, difference: exact - avg, change: avg > 0 ? exact / avg - 1 : null, accountsMoved: moved.length, losingOnlyByType: flips };
  })();
  const findings = [], acc = (x) => x.toLocaleString('en-US') + ' account' + (x === 1 ? '' : 's');
  if (out.byType && out.byType.losingOnlyByType) findings.push({ level: 'warn', id: 'accounts-type-losing', text: `${acc(out.byType.losingOnlyByType)} ${out.byType.losingOnlyByType === 1 ? 'loses' : 'lose'} money once ${out.byType.losingOnlyByType === 1 ? 'its' : 'their'} tasks are costed by type, and would look profitable at the average cost of a task.` });
  if (out.losing.count) findings.push({ level: 'warn', id: 'accounts-losing', text: `${out.losing.count.toLocaleString('en-US')} of ${acc(N)} (${pct(out.losing.share)}) ${out.losing.count === 1 ? 'loses' : 'lose'} money at these prices: ${money(out.losing.loss)} a month${out.losing.count === 1 ? '' : ' between them'}.` });
  if (out.blendedMargin !== null && out.blendedMargin < n.targetMargin - 1e-9 && normal.allInMargin >= n.targetMargin - 1e-9) {
    findings.push({ level: 'warn', id: 'accounts-blend-under', text: `Across your accounts the all-in margin is ${pct(out.blendedMargin)}, below your ${pct(n.targetMargin)} target, though the typical account built from averages shows ${pct(normal.allInMargin)}. The averages hide what the heavier accounts cost.` });
  }
  if (N >= 2 && top.inferenceShare !== null && top.revenueShare !== null) findings.push({ level: 'note', id: 'accounts-heaviest', text: `The heaviest ${k === 1 ? 'account runs' : k.toLocaleString('en-US') + ' accounts run'} ${pct(top.inferenceShare)} of the inference cost and ${k === 1 ? 'pays' : 'pay'} ${pct(top.revenueShare)} of the revenue.` });
  out.findings = findings;
  // The reading in sentences, so every surface that shows it says the same thing.
  const m = (v) => (v === null ? 'none' : pct(v)), c = (x) => x.toLocaleString('en-US');
  const lines = [
    `All-in margin across them: ${m(out.blendedMargin)} (${money(totals.allIn)} a month on ${money(totals.revenue)} revenue). The typical account above: ${pct(normal.allInMargin)}.`,
    `Losing money: ${c(out.losing.count)}${out.losing.count ? ' (' + money(out.losing.loss) + ' a month)' : ''}. Making money under your ${pct(n.targetMargin)} target: ${c(out.under.count)}. At or above it: ${c(out.meets.count)}.`,
  ];
  if (out.losing.count) {
    const fixed = normal.free ? 'hosting and the free tier cost' : 'hosting costs';
    lines.push(`Of the losing: ${c(out.losing.onUsage)} on usage, ${c(out.losing.onFixedCosts)} before any usage${out.losing.onFixedCosts ? ` (${fixed} more than the account pays)` : ''}.`);
  }
  lines.push(`Margin by account: lowest ${m(out.margin.lowest)}, median ${m(out.margin.median)}, highest ${m(out.margin.highest)}.`);
  if (N >= 2 && top.inferenceShare !== null && top.revenueShare !== null) lines.push(`The heaviest ${k === 1 ? 'account runs' : c(k) + ' accounts run'} ${pct(top.inferenceShare)} of the inference cost and ${k === 1 ? 'pays' : 'pay'} ${pct(top.revenueShare)} of the revenue.`);
  if (out.byType) {
    const b = out.byType, all = b.accounts === N;
    lines.push(`Costed by task type: ${all ? (N === 1 ? 'the account' : N === 2 ? 'both accounts' : 'all ' + c(N)) : c(b.accounts) + ' of ' + acc(N)}. Inference ${money(b.inference)} a month, where the average cost of a task would give ${money(b.atAverage)}` + (b.change === null || Math.abs(b.difference) <= 1e-9 * Math.max(1, b.atAverage) ? '.' : ` (${b.difference > 0 ? '+' : '\u2212'}${pct(Math.abs(b.change))}).`));
  }
  if (out.tasks.mean !== null) lines.push(`Tasks per account a month: ${c(Math.round(out.tasks.typical))} in the typical account above, ${c(Math.round(out.tasks.mean))} on average across ${out.tasks.accounts === N ? 'these' : 'the ' + c(out.tasks.accounts) + ' with a task count'}.`);
  const notes = [];
  if (out.costPerTask !== null) notes.push(`Inference here = an account's tasks x ${money(out.costPerTask)}, the average cost of a task above${out.byType ? ', for accounts given as one total' : ''}. An account that mostly runs the costlier task types costs more than shown; give its tasks by type to cost it exactly.`);
  if (out.byType) notes.push('An account with tasks by type is costed at each type\'s cost per task above, at the model prices and routing you gave.');
  notes.push(`${normal.free ? 'The free tier and hosting are' : 'Hosting is'} charged to each account as above. The same prices apply to all; give "revenue" for an account on a discount.`);
  out.lines = lines; out.notes = notes;
  return out;
}

// Invented accounts for trying the tool: most are light, a few are heavy. Not real customers.
function sampleAccounts(count, seed) {
  let a = (seed || 11) | 0;
  const rnd = () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const out = [];
  for (let i = 0; i < (count || 40); i++) {
    const seats = 1 + Math.floor(Math.pow(rnd(), 2.2) * 24);
    const heavy = rnd() < 0.12 ? 3 + rnd() * 5 : 0.25 + rnd() * 1.3;       // about one account in eight is a heavy user
    out.push({ name: 'Example account ' + (i + 1), seats, tasks: Math.round(seats * 0.75 * 240 * heavy / 10) * 10 });
  }
  return out;
}

// The same invented accounts with their tasks split across your task types: each account's mix varies around
// the typical one (tasks per active user), so some run more of the costlier types. Not real customers.
function sampleAccountsByType(count, seed, tasks) {
  const types = arr(tasks).filter((t) => t && has(t.name)).map((t) => ({ name: str(t.name), w: Number(t.perActiveUser) > 0 && Number.isFinite(Number(t.perActiveUser)) ? Number(t.perActiveUser) : 0 }));
  if (!types.length) return sampleAccounts(count, seed);
  if (!types.some((t) => t.w > 0)) types.forEach((t) => { t.w = 1; });
  let a = ((seed || 11) + 7) | 0;
  const rnd = () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return sampleAccounts(count, seed).map((x) => {
    const w = types.map((t) => t.w * (0.2 + 1.6 * rnd())), sum = w.reduce((s, v) => s + v, 0), byType = {};
    types.forEach((t, j) => { byType[t.name] = Math.round(x.tasks * w[j] / sum / 10) * 10; });
    return { name: x.name, seats: x.seats, tasksByType: byType };
  });
}

// ---- pricing models side by side: the same accounts, or the typical account, billed under each model
const PM_MAX = 6;             // pricing models in one run, beside the plan in force today
const PM_TYPES = ['seat', 'flat', 'usage', 'hybrid', 'outcome'];
const PM_LABEL = { seat: 'Per seat', flat: 'Flat', usage: 'Usage', hybrid: 'Hybrid', outcome: 'Outcome' };
const PM_FIELDS = {
  seat: ['pricePerSeat'],
  flat: ['price'],
  usage: ['pricePerTask', 'minimum'],
  hybrid: ['basis', 'price', 'includedTasks', 'includedPer', 'overagePrice'],
  outcome: ['pricePerOutcome', 'outcomeRate', 'platformFee'],
};
const PM_BIG = 1e9;           // no price in a pricing model may be larger than this
const PM_SAME = 0.005;        // a bill within half a cent of today's counts as unchanged
const PM_RISES = 5;           // accounts listed per model, by the largest rise in their bill

function pricingModelsRead(n, normal, spike, accounts, raw) {
  if (!Array.isArray(raw)) die('"pricingModels" must be a list of pricing models.', 'For example [{ "name": "Usage", "type": "usage", "pricePerTask": 0.05 }].');
  if (!raw.length) die('"pricingModels" is empty.', 'Give at least one pricing model, or leave "pricingModels" out.');
  if (raw.length > PM_MAX) die(`"pricingModels" has ${raw.length} models; this engine compares up to ${PM_MAX} beside the plan you have today.`);
  const q = n.other.supportPct + n.other.paymentPct, c = (x) => x.toLocaleString('en-US');
  const price = (m, k, at, o) => {
    const v = m[k];
    if (v === undefined || v === null) { if (o.required) die(`"${at}" needs "${k}".`, o.hint); return o.def; }
    if (typeof v !== 'number' || !Number.isFinite(v)) die(`"${at}.${k}" must be a number (got ${JSON.stringify(v)}).`);
    if (v < 0 || (o.positive && v === 0)) die(`"${at}.${k}" must be ${o.positive ? 'more than 0' : '0 or more'} (got ${JSON.stringify(v)}).`);
    if (v > (o.max === undefined ? PM_BIG : o.max)) die(`"${at}.${k}" must be ${o.max === undefined ? 'at most 1,000,000,000' : o.max + ' or less'} (got ${JSON.stringify(v)}).`);
    return v;
  };
  const side = (m, k, at, def) => {
    if (m[k] === undefined || m[k] === null) return def;
    if (m[k] !== 'seat' && m[k] !== 'account') die(`"${at}.${k}" must be "seat" or "account" (got ${JSON.stringify(m[k])}).`);
    return m[k];
  };
  // Every model is reduced to the same terms: a fee per account, a price per seat, tasks included per account
  // and per seat, a price per task beyond them, a minimum bill, and a price per outcome.
  const models = raw.map((m, i) => {
    const at = `pricingModels[${i + 1}]`;
    if (!m || typeof m !== 'object' || Array.isArray(m)) die(`"${at}" must be an object.`, 'For example { "name": "Usage", "type": "usage", "pricePerTask": 0.05 }.');
    if (m.type === undefined || m.type === null) die(`"${at}" needs "type": one of ${PM_TYPES.map((t) => '"' + t + '"').join(', ')}.`);
    if (PM_TYPES.indexOf(m.type) < 0) die(`"${at}.type" must be one of ${PM_TYPES.map((t) => '"' + t + '"').join(', ')} (got ${JSON.stringify(m.type)}).`);
    Object.keys(m).forEach((k) => { if (k !== 'name' && k !== 'type' && PM_FIELDS[m.type].indexOf(k) < 0) die(`Unknown field "${at}.${k}" for a "${m.type}" model.`, 'Allowed: name, type, ' + PM_FIELDS[m.type].join(', ') + '.'); });
    if (m.name !== undefined && m.name !== null && (typeof m.name !== 'string' || /[\r\n\u0000-\u001f\u007f]/.test(m.name) || m.name.trim().length > 60)) die(`"${at}.name" must be one line of up to 60 characters.`);
    const t = { fee: 0, perSeat: 0, included: 0, includedPerSeat: 0, perTask: 0, minimum: 0, perOutcome: 0, outcomeRate: 0, unlimited: false };
    let terms, needsSeats = false, scaled;
    if (m.type === 'seat') {
      t.perSeat = price(m, 'pricePerSeat', at, { required: true, positive: true }); t.unlimited = true; needsSeats = true;
      terms = `${money(t.perSeat)} a seat`; scaled = (k) => `${money(t.perSeat * k)} a seat`;
    } else if (m.type === 'flat') {
      t.fee = price(m, 'price', at, { required: true, positive: true }); t.unlimited = true;
      terms = `${money(t.fee)} an account`; scaled = (k) => `${money(t.fee * k)} an account`;
    } else if (m.type === 'usage') {
      t.perTask = price(m, 'pricePerTask', at, { required: true, positive: true });
      t.minimum = price(m, 'minimum', at, { def: 0 });
      terms = `${money(t.perTask)} a task${t.minimum ? `, ${money(t.minimum)} minimum` : ''}`;
      scaled = (k) => `${money(t.perTask * k)} a task${t.minimum ? `, ${money(t.minimum * k)} minimum` : ''}`;
    } else if (m.type === 'hybrid') {
      const basis = side(m, 'basis', at, 'account'), per = side(m, 'includedPer', at, basis);
      const base = price(m, 'price', at, { required: true });
      const inc = price(m, 'includedTasks', at, { required: true, max: ACC_BIG, hint: 'The tasks, or credits, the price includes each month. One credit is one task here.' });
      t.perTask = price(m, 'overagePrice', at, { required: true, positive: true, hint: 'The price of a task beyond the included ones. For unlimited usage, use a "seat" or "flat" model.' });
      if (basis === 'seat') t.perSeat = base; else t.fee = base;
      if (per === 'seat') t.includedPerSeat = inc; else t.included = inc;
      needsSeats = basis === 'seat' || per === 'seat';
      const unit = basis === 'seat' ? 'a seat' : 'an account';
      terms = `${money(base)} ${unit}, ${c(inc)} tasks included ${per === 'seat' ? 'a seat' : 'an account'}, then ${money(t.perTask)} a task`;
      scaled = (k) => `${money(base * k)} ${unit} and ${money(t.perTask * k)} a task beyond the included ones`;
    } else {
      t.perOutcome = price(m, 'pricePerOutcome', at, { required: true, positive: true });
      t.outcomeRate = price(m, 'outcomeRate', at, { required: true, positive: true, max: 1, hint: 'The share of tasks that end in an outcome you bill for, as a fraction: 0.4 means 40 of every 100 tasks.' });
      t.fee = price(m, 'platformFee', at, { def: 0 });
      terms = `${t.fee ? money(t.fee) + ' an account + ' : ''}${money(t.perOutcome)} an outcome, ${pct(t.outcomeRate)} of tasks`;
      scaled = (k) => `${t.fee ? money(t.fee * k) + ' an account + ' : ''}${money(t.perOutcome * k)} an outcome`;
    }
    return { name: has(m.name) ? str(m.name) : `${PM_LABEL[m.type]} ${i + 1}`, type: m.type, label: PM_LABEL[m.type], terms, t, needsSeats, scaled, at };
  });
  const seen = {};
  models.forEach((m) => { const k = m.name.toLowerCase(); if (seen[k] || k === 'your plan today') die(`Two pricing models are named "${m.name}".`, 'Give each a distinct name. "Your plan today" is taken by the plan in force.'); seen[k] = true; });

  // ---- who is billed: every account given, or the one typical account
  const onAccounts = !!accounts;
  const units = onAccounts ? accounts.rows.map((r, i) => {
    if (r.tasks === null) die(`"accounts[${i + 1}]" needs "tasks" to be billed under another pricing model.`, 'Give the tasks each account ran in the month, or leave "pricingModels" out.');
    return { name: r.name, seats: r.seats, tasks: r.tasks, inference: r.inference, today: r.revenue, todayFixed: r.revenueGiven };
  }) : [{ name: 'The typical account', seats: n.plan.users, tasks: normal.tasks, inference: normal.inference, today: normal.revenue, todayFixed: false }];
  models.forEach((m) => {
    if (!m.needsSeats) return;
    const i = units.findIndex((u) => u.seats === null);
    if (i >= 0) die(`"${m.at}" is priced or metered per seat, and "accounts[${i + 1}]" has no "seats".`, 'Give seats for every account, or price that model per account.');
  });
  const fixed = n.other.hostingPerAccount + normal.freeCarry;   // charged to an account whatever it is billed
  const bill = (t, u, k) => {
    const tasks = u.tasks * k, seats = u.seats === null ? 0 : u.seats;
    const over = t.unlimited ? 0 : Math.max(0, tasks - t.included - t.includedPerSeat * seats) * t.perTask;
    return Math.max(t.minimum, t.fee + t.perSeat * seats + over + tasks * t.outcomeRate * t.perOutcome);
  };
  // The plan in force, in the same terms. An account whose "revenue" was given keeps that bill at the spike.
  const planT = { fee: n.plan.basis === 'seat' ? 0 : n.plan.price, perSeat: n.plan.basis === 'seat' ? n.plan.price : 0, included: n.plan.included === null ? 0 : n.plan.included,
    includedPerSeat: 0, perTask: n.plan.overage, minimum: 0, perOutcome: 0, outcomeRate: 0, unlimited: n.plan.included === null };
  const planTerms = `${money(n.plan.price)} ${n.plan.basis === 'seat' ? 'a seat' : 'an account'}` + (n.plan.included === null ? ', unlimited usage'
    : `, ${c(Math.round(n.plan.included))} tasks included an account` + (n.plan.overage > 0 ? `, then ${money(n.plan.overage)} a task` : ', no overage billed'));
  const planScaled = (k) => `${money(n.plan.price * k)} ${n.plan.basis === 'seat' ? 'a seat' : 'an account'}` + (n.plan.included !== null && n.plan.overage > 0 ? ` and ${money(n.plan.overage * k)} a task beyond the included ones` : '');
  const read = (billOf, k) => {
    let revenue = 0, inference = 0, allIn = 0, losing = 0, under = 0, meets = 0, lowest = null;
    const bills = units.map((u) => {
      const b = billOf(u, k), inf = u.inference * k, net = b - inf - fixed - b * q, mg = b > 0 ? net / b : null;
      revenue += b; inference += inf; allIn += net;
      if (net < 0) losing++; else if (mg !== null && mg >= n.targetMargin - 1e-9) meets++; else under++;
      if (mg !== null && (lowest === null || mg < lowest)) lowest = mg;
      return b;
    });
    return { revenue, inference, other: fixed * units.length + revenue * q - normal.freeCarry * units.length, freeCarry: normal.freeCarry * units.length, allIn, margin: revenue > 0 ? allIn / revenue : null, losing, under, meets, lowestMargin: lowest, bills };
  };
  const todayBill = (u, k) => (k === 1 ? u.today : u.todayFixed ? u.today : bill(planT, u, k));
  const todayNormal = read(todayBill, 1), todaySpike = read(todayBill, n.spike);
  const strip = (s) => { const o = Object.assign({}, s); delete o.bills; return o; };
  const room = 1 - q - n.targetMargin;
  const target = (s, scaled) => {
    const cost = s.inference + fixed * units.length;
    if (room <= 0 || !(s.revenue > 0)) return { reachable: false, scale: null, text: 'No price reaches your target: support and payment fees take too much of revenue.' };
    const k = cost / (s.revenue * room);
    return { reachable: true, scale: k, met: k <= 1 + 1e-9, text: k <= 1 + 1e-9 ? 'At or above your target as priced.' : `${scaled(k)} (every price x ${Math.round(k * 100) / 100}).` };
  };
  const rows = [{ name: 'Your plan today', type: 'today', label: 'Today', terms: planTerms, today: true, normal: strip(todayNormal), spike: strip(todaySpike), vsToday: null, forTarget: target(todayNormal, planScaled) }];
  models.forEach((m) => {
    const s1 = read((u, k) => bill(m.t, u, k), 1), s2 = read((u, k) => bill(m.t, u, n.spike), n.spike);
    let more = 0, less = 0, same = 0;
    const rises = [];
    units.forEach((u, i) => {
      const d = s1.bills[i] - u.today;
      if (d > PM_SAME) { more++; rises.push({ name: u.name, from: u.today, to: s1.bills[i], rise: d, i }); } else if (d < -PM_SAME) less++; else same++;
    });
    rises.sort((a, b) => b.rise - a.rise || a.i - b.i);
    rows.push({ name: m.name, type: m.type, label: m.label, terms: m.terms, today: false, normal: strip(s1), spike: strip(s2),
      vsToday: { revenue: s1.revenue - todayNormal.revenue, revenuePct: todayNormal.revenue > 0 ? s1.revenue / todayNormal.revenue - 1 : null, more, less, same,
        rises: rises.slice(0, PM_RISES).map((r) => ({ name: r.name, from: r.from, to: r.to })) },
      forTarget: target(s1, m.scaled) });
  });

  // ---- the reading in sentences, so every surface that shows it says the same thing
  const N = units.length, mg = (v) => (v === null ? 'none' : pct(v)), who = onAccounts ? `${c(N)} account${N === 1 ? '' : 's'}` : 'the typical account';
  const best = (f) => { let b = null; rows.forEach((r) => { const v = f(r); if (v !== null && (b === null || v > f(b) + 1e-12)) b = r; }); return b; };
  const lines = [];
  const top1 = best((r) => r.normal.margin), top2 = best((r) => r.spike.margin);
  if (top1 && top2) lines.push(`Highest all-in margin at normal usage: ${top1.name} (${mg(top1.normal.margin)}). At ${times(n.spike)} usage: ${top2.name} (${mg(top2.spike.margin)}).`);
  if (onAccounts && N > 1) {
    const few = Math.min.apply(null, rows.map((r) => r.normal.losing)), names = rows.filter((r) => r.normal.losing === few).map((r) => r.name);
    lines.push(names.length === rows.length ? (few === 0 ? 'No model leaves an account losing money at normal usage.' : `Every model leaves ${c(few)} of ${c(N)} accounts losing money at normal usage.`)
      : `Fewest accounts losing money at normal usage: ${names.join('; ')} (${c(few)} of ${c(N)}).`);
  }
  rows.forEach((r) => {
    if (r.today) return;
    const v = r.vsToday;
    let s = `${r.name} (${r.terms}): all-in margin ${mg(r.normal.margin)} at normal usage and ${mg(r.spike.margin)} at ${times(n.spike)}.`;
    if (onAccounts) {
      s += ` ${c(r.normal.losing)} of ${c(N)} ${r.normal.losing === 1 ? 'loses' : 'lose'} money, ${c(r.spike.losing)} at ${times(n.spike)}.`;
      s += v.revenuePct === null ? '' : Math.abs(v.revenue) <= PM_SAME ? ' Revenue matches today\'s.' : ` Revenue is ${pct(Math.abs(v.revenuePct))} ${v.revenue > 0 ? 'above' : 'below'} today's: ${c(v.more)} ${v.more === 1 ? 'pays' : 'pay'} more, ${c(v.less)} ${v.less === 1 ? 'pays' : 'pay'} less${v.same ? `, ${c(v.same)} the same` : ''}.`;
    } else {
      s += r.spike.allIn < 0 ? ` The account loses money at ${times(n.spike)}.` : '';
      s += ` Its bill is ${money(r.normal.revenue)} a month against ${money(todayNormal.revenue)} today.`;
    }
    lines.push(s);
  });
  const notes = [`Each model bills ${who} for the same seats and tasks, and carries the same costs. Usage is held as it is: a new price can change how much people use.`];
  if (models.some((m) => m.type === 'outcome')) notes.push('Outcome pricing here gives every account the same share of tasks that end in an outcome. An account with a lower share pays less and costs the same.');
  if (models.some((m) => m.type === 'hybrid')) notes.push('In a hybrid model one credit is one task.');
  if (onAccounts && units.some((u) => u.todayFixed)) notes.push(`An account whose "revenue" was given keeps that bill under your plan today at ${times(n.spike)}.`);
  notes.push('AAJ\'s view: a higher margin does not make a model the better one. Check what buyers will pay before you switch.');
  const findings = [], where = onAccounts ? 'across ' + who : 'on the typical account';
  const turn = rows.filter((r) => !r.today && r.normal.allIn >= 0 && r.spike.allIn < 0).map((r) => r.name);
  if (turn.length) findings.push({ level: 'warn', id: 'models-spike-loss', text: `At ${times(n.spike)} usage ${turn.length === 1 ? 'this pricing model loses' : 'these pricing models lose'} money ${where}: ${turn.join('; ')}.` });
  const under = rows.filter((r) => !r.today && r.normal.allIn < 0).map((r) => r.name);
  if (under.length) findings.push({ level: 'warn', id: 'models-loss', text: `At normal usage ${under.length === 1 ? 'this pricing model loses' : 'these pricing models lose'} money ${where}: ${under.join('; ')}.` });
  return { on: onAccounts ? 'accounts' : 'typical', units: N, spikeMultiplier: n.spike, targetMargin: n.targetMargin, rows, lines, notes, findings, rules: { PM_MAX, PM_SAME, PM_RISES } };
}

function build(cfg) {
  if (cfg && typeof cfg === 'object' && !Array.isArray(cfg) && cfg.freeTierLimit !== undefined && cfg.plan === undefined) {
    const others = Object.keys(cfg).filter((k) => k !== 'freeTierLimit' && k !== 'today');
    if (others.length) die(`On its own, "freeTierLimit" takes no other fields (got ${others.map((k) => '"' + k + '"').join(', ')}).`, 'Give the full config with a plan, or only freeTierLimit with costPerTask and marginPerConversion.');
    if (cfg.today !== undefined && !blank(cfg.today) && !parseDate(cfg.today)) die('"today" must be a real date as YYYY-MM-DD.');
    return { mode: 'free-tier-limit', freeTierLimit: freeTierLimit(cfg.freeTierLimit, null) };
  }
  const n = normalise(cfg);
  const now = n.today || new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate()));
  const findings = [];
  const add = (level, id, text) => findings.push({ level, id, text });

  const normal = scenario(n, BASE);
  const spike = scenario(n, { usage: n.spike });
  const q = n.other.supportPct + n.other.paymentPct;

  // ---- price freshness: every price the founder entered carries a checked date
  const priced = n.models.map((m) => ({ kind: 'model', name: m.name, checked: m.checked }))
    .concat(n.tasks.filter((t) => t.direct).map((t) => ({ kind: 'task', name: t.name, checked: t.checked })));
  const ages = priced.map((x) => {
    const d = parseDate(x.checked);
    const age = d ? Math.round((now - d) / 86400000) : null;
    const what = x.kind === 'model' ? `"${x.name}" prices` : `The cost per task for "${x.name}"`;
    if (age === null) add('warn', 'price-undated', `${what} have no price-checked date. Provider prices change; record when you checked so you know when to re-check.`);
    else if (age > STALE_DAYS) add('warn', 'price-stale', `${what} were checked ${age} days ago. Provider prices change; re-check them before you rely on this result. This engine flags anything older than ${STALE_DAYS} days.`);
    return { kind: x.kind, name: x.name, checked: x.checked || null, ageDays: age, stale: age !== null && age > STALE_DAYS };
  });

  // ---- usage terms
  if (n.plan.included === null) {
    add('note', 'uncapped', 'No usage limit on the plan. Inference cost grows with every task while revenue stays flat; the usage break-even shows where an account stops paying.');
  } else if (n.plan.overage <= 0) {
    add('note', 'overage-unbilled', `No overage price. Usage beyond the ${Math.round(n.plan.included)} included tasks is treated as unbilled. If you hard-cap usage instead, that cost does not occur.`);
  } else {
    const floor = normal.avgCostPerTask / (1 - q);
    if (n.plan.overage < floor) add('warn', 'overage-loses', `The overage price (${money(n.plan.overage)} a task) is below what an average task costs you after fees (${money(floor)}). Every task over the included amount loses money.`);
  }
  if (spike.allIn < 0) add('warn', 'spike-underwater', `At ${times(n.spike)} usage an account loses ${money(-spike.allIn)} a month. Heavy users cost more than they pay.`);

  // ---- verdict against the founder's own target
  const meets = normal.allInMargin >= n.targetMargin - 1e-9;
  let verdict;
  if (normal.allIn < 0) {
    verdict = { level: 'underwater', headline: 'Underwater', body: `Each paid account loses ${money(-normal.allIn)} a month at normal usage, after inference, other variable costs${n.free ? ' and the free tier it carries' : ''}.` };
  } else if (meets && spike.allIn >= 0) {
    verdict = { level: 'healthy', headline: 'Healthy against your target', body: `All-in margin is ${pct(normal.allInMargin)} at normal usage, at or above your ${pct(n.targetMargin)} target, and an account still makes money at ${times(n.spike)} usage.` };
  } else {
    const why = [];
    if (!meets) why.push(`all-in margin is ${pct(normal.allInMargin)}, below your ${pct(n.targetMargin)} target`);
    if (spike.allIn < 0) why.push(`an account loses money at ${times(n.spike)} usage`);
    verdict = { level: 'thin', headline: 'Thin', body: `Each account makes money at normal usage, but ${why.join(', and ')}.` };
  }

  // ---- break-evens
  const breakEven = priceFor(n, normal, 0);
  const targetPrice = priceFor(n, normal, n.targetMargin);
  const usage = usageBreakEven(n, normal);
  // ---- one seat (or one account), for the Pricing and AI Margin Lab: what it costs to serve and what usage it is billed
  const r6 = (v) => Math.round(v * 1e6) / 1e6;
  const per = n.plan.basis === 'seat' ? n.plan.users : 1, feeShare = n.other.supportPct + n.other.paymentPct;
  const serve = (s) => r6((s.inference + n.other.hostingPerAccount + s.freeCarry) / per);
  const perUnit = { basis: n.plan.basis, perAccount: per, price: n.plan.price, costToServe: serve(normal), usageRevenue: r6(normal.overage / per), feeShare: r6(feeShare), targetMargin: n.targetMargin,
    spike: { multiplier: n.spike, costToServe: serve(spike), usageRevenue: r6(spike.overage / per) } };

  // ---- levers: fixed what-if moves, ranked by change in all-in margin per account
  const levers = [];
  const tryLever = (id, label, move, adj, caveat) => {
    const s = scenario(n, adj);
    const gain = s.allIn - normal.allIn;
    if (gain > 1e-9) levers.push({ id, label, move, gain, allInAfter: s.allIn, marginAfter: s.allInMargin, marginPoints: (s.allInMargin - normal.allInMargin) * 100, caveat: caveat || '' });
  };
  tryLever('price', 'Raise the plan price', `+${LEVER.price * 100}% on the plan price`, { price: 1 + LEVER.price }, 'Check what buyers will pay before you move it.');
  const tokenTasks = n.tasks.filter((t) => !t.direct);
  if (n.models.length > 1 && tokenTasks.length) {
    const full = n.models.map((m, i) => tokenTasks.reduce((s, t) => s + t.perActiveUser * taskCost(t, n.models, n.models.map((_, j) => (j === i ? 1 : 0)), 1), 0));
    let hi = -1, lo = -1;
    full.forEach((c, i) => {
      if (n.models[i].share > 0 && (hi < 0 || c > full[hi])) hi = i;
      if (lo < 0 || c < full[lo]) lo = i;
    });
    if (hi >= 0 && lo >= 0 && hi !== lo && full[hi] > full[lo]) {
      const move = Math.min(LEVER.routing, n.models[hi].share);
      const shares = n.models.map((m, i) => (i === hi ? m.share - move : i === lo ? m.share + move : m.share));
      tryLever('routing', 'Route more tasks to the cheaper model', `move ${Math.round(move * 100)} points of task share from "${n.models[hi].name}" to "${n.models[lo].name}"`, { shares }, 'Only if the cheaper model does those tasks well enough. Test quality first.');
    }
  }
  if (tokenTasks.length) tryLever('tokens', 'Trim tokens per task', `-${LEVER.tokens * 100}% input and output tokens per task (shorter prompts and outputs)`, { tokens: 1 - LEVER.tokens }, 'Check output quality holds.');
  if (n.plan.included !== null && n.plan.overage > 0) tryLever('included', 'Lower the included usage', `-${LEVER.included * 100}% included tasks per account`, { included: 1 - LEVER.included }, 'Raises bills for heavy users; watch for churn.');
  if (n.free) tryLever('free', 'Tighten the free tier', `-${LEVER.free * 100}% usage per free user`, { free: 1 - LEVER.free }, 'May slow free-to-paid conversion.');
  levers.sort((x, y) => y.gain - x.gain);

  const model = {
    mode: 'model',
    plan: n.plan, targetMargin: n.targetMargin, spikeMultiplier: n.spike,
    models: n.models, normal, spike,
    breakEven: { price: breakEven, targetPrice, usage }, perUnit,
    verdict, levers: levers.slice(0, 3), allLevers: levers, findings, prices: ages,
    rules: { STALE_DAYS, DEFAULT_SPIKE, LEVER },
  };
  if (cfg.freeTierLimit !== undefined) model.freeTierLimit = freeTierLimit(cfg.freeTierLimit, Object.assign({}, model, { free: n.free }));
  if (cfg.accounts !== undefined && cfg.accounts !== null) {
    model.accounts = accountsRead(n, normal, cfg.accounts);
    model.accounts.findings.forEach((f) => findings.push(f));
  }
  if (cfg.pricingModels !== undefined && cfg.pricingModels !== null) {
    model.pricingModels = pricingModelsRead(n, normal, spike, model.accounts || null, cfg.pricingModels);
    model.pricingModels.findings.forEach((f) => findings.push(f));
  }
  return model;
}
/* aaj:core:end */

/* ─────────────────────────── rendering ─────────────────────────── */

function renderLimit(t, L) {
  const f = t.inputs;
  const pctx = (v) => (v > 0 && v < 0.01 ? (Math.round(v * 10000) / 100) + '%' : pct(v));
  const capTxt = (x, st) => st === 'no-room' ? 'no room for any free usage' : st === 'unlimited' ? 'no practical limit' : x.toLocaleString('en-US') + ' task' + (x === 1 ? '' : 's') + ' per active free user a month';
  const beLines = (c) => {
    if (c.breakEvenStatus === 'no-cost') return ['Break-even conversion: none needed. This cap costs nothing.'];
    if (c.breakEvenStatus === 'never') return ['Break-even conversion: none. Converted users bring no margin, so no conversion rate repays this cap.'];
    if (c.breakEvenStatus === 'out-of-reach') return [`Break-even conversion: out of reach. Even if every free user converted, this cap would cost more than the ${f.marginMonths} month${f.marginMonths === 1 ? '' : 's'} of margin you allow.`];
    return [`Break-even conversion: ${pctUp(c.breakEvenConversion)} (at least 1 paying user in every ${c.payingOneIn.toLocaleString('en-US')} free sign-up${c.payingOneIn === 1 ? '' : 's'})`,
      `  = ${money(c.costPerSignup)} per free sign-up over ${f.months} month${f.months === 1 ? '' : 's'} on free / (${money(f.margin)} margin a month x ${f.marginMonths} month${f.marginMonths === 1 ? '' : 's'} of margin you allow)`,
      '  Below this rate, the cap costs more than the margin you allow the free tier.'];
  };
  if (f.conversion === null) {
    const c = t.current;
    L.push('Break-even conversion for your current cap (no conversion rate given)');
    L.push(`  Your current cap of ${c.cap.toLocaleString('en-US')} task${c.cap === 1 ? '' : 's'}${t.source.currentCap === 'entered' ? '' : ' (' + t.source.currentCap + ')'}: ${money(c.costPerFreeUserMonth)} per free user a month, ${money(c.costPerSignup)} over ${f.months} month${f.months === 1 ? '' : 's'} on free.`);
    L.push(`    assumes ${pct(f.active)} of free users are active and they use ${pct(f.used)} of the cap`);
    L.push(`  Cost of one free task: ${money(f.cpt)} (${t.source.costPerTask}). Margin per converted free user: ${money(f.margin)} (${t.source.margin}).`);
    beLines(c).forEach((x) => L.push('  ' + x));
    L.push('  Give conversionRate as well to get the most free usage you can afford and to check this cap against it.');
    if (t.seatPlan && t.source.margin !== 'entered') L.push('  Seat plan: if a converted free user brings a whole account, enter marginPerConversion for the account instead.');
    return;
  }
  L.push('Free-tier limit (from your conversion and the margin you allow the free tier)');
  if (f.margin <= 0) L.push(`  Each converted free user brings ${money(f.margin)} a month before free-tier costs, so nothing is left to pay for a free tier.`);
  else {
    L.push(`  Each free user may cost up to ${money(t.budgetPerFreeUser)} over ${f.months} month${f.months === 1 ? '' : 's'} on free`);
    L.push(`    = ${pctx(f.conversion)} conversion x ${money(f.margin)} margin a month x ${f.marginMonths} month${f.marginMonths === 1 ? '' : 's'} of margin you allow the free tier`);
    L.push(`  That leaves ${money(t.inferenceBudgetPerMonth)} a month for inference per free user` + (f.other > 0 ? ` after ${money(f.other)} other cost` : ''));
  }
  L.push(`  Cost of one free task: ${money(f.cpt)} (${t.source.costPerTask}). Margin per converted free user: ${money(f.margin)} (${t.source.margin}).`);
  L.push(`  Most the free tier can afford: ${capTxt(t.cap, t.status)}`);
  L.push(`    a ceiling, not a recommended setting; assumes ${pct(f.active)} of free users are active, they use ${pct(f.used)} of the cap, and conversion doesn't change with the cap`);
  if (t.whatIf.length) {
    L.push('  If conversion is different (AAJ\'s what-ifs):');
    t.whatIf.forEach((w) => L.push(`    ${pctx(w.conversionRate)} conversion -> ${capTxt(w.cap, w.status)}`));
  }
  if (t.current) {
    const c = t.current;
    L.push(`  Your current cap of ${c.cap.toLocaleString('en-US')} task${c.cap === 1 ? '' : 's'}${t.source.currentCap === 'entered' ? '' : ' (' + t.source.currentCap + ')'}: ${money(c.costPerFreeUserMonth)} per free user a month, ${money(c.costPerConversion)} of free-tier cost behind each converted free user.`);
    L.push('    ' + (c.costPerFreeUserMonth === 0 ? 'No free-tier cost at this cap.'
      : c.marginMonths === null ? 'Converted users bring no margin, so this cost is never repaid.'
      : `That is ${c.marginMonths < 0.1 ? 'under 0.1' : Math.round(c.marginMonths * 10) / 10} months of their margin: ${c.withinTarget ? 'within' : 'over'} the ${f.marginMonths} you allow.`));
    if (c.costPerFreeUserMonth > 0 && c.breakEvenStatus !== 'never') beLines(c).forEach((x) => L.push('    ' + x));
  }
  if (t.modelFree) L.push(`  For comparison, the model above charges the same free tier as ${money(t.modelFree.perPaidAccount)} a month to each paid account: the same cost, seen month by month instead of per converted user. Don't add the two.`);
  if (t.seatPlan && t.source.margin !== 'entered') L.push('  Seat plan: if a converted free user brings a whole account, enter marginPerConversion for the account instead.');
}

function renderAccounts(r, L) {
  const a = r.accounts, n = (x) => x.toLocaleString('en-US');
  const m = (v) => (v === null ? 'none' : pct(v));
  L.push(`Your accounts, one by one (${n(a.count)} account${a.count === 1 ? '' : 's'})`);
  a.lines.forEach((x) => L.push('  ' + x));
  const shown = a.worst.slice(0, ACC_SHOWN).map((i) => a.rows[i]);
  const w = Math.min(34, Math.max(22, ...shown.map((x) => x.name.length)));
  const cut = (s) => (s.length > w ? s.slice(0, w - 3) + '...' : s);
  L.push(`  ${(a.count > ACC_SHOWN ? 'Worst ' + ACC_SHOWN + ' of ' + n(a.count) : 'By account, worst first').padEnd(w)} ${'seats'.padStart(6)} ${'tasks'.padStart(10)} ${'revenue'.padStart(12)} ${'inference'.padStart(12)} ${'all-in'.padStart(12)} ${'margin'.padStart(8)}`);
  shown.forEach((x) => L.push(`  ${cut(x.name).padEnd(w)} ${(x.seats === null ? '' : n(x.seats)).padStart(6)} ${(x.tasks === null ? '' : n(Math.round(x.tasks))).padStart(10)} ${money(x.revenue).padStart(12)} ${money(x.inference).padStart(12)} ${money(x.allIn).padStart(12)} ${m(x.margin).padStart(8)}`));
  a.notes.forEach((x) => L.push('  ' + x));
}

function renderModels(r, L) {
  const p = r.pricingModels, m = (v) => (v === null ? 'none' : pct(v)), n = (x) => x.toLocaleString('en-US');
  L.push(`Pricing models, side by side (${p.on === 'accounts' ? n(p.units) + ' account' + (p.units === 1 ? '' : 's') : 'the typical account'}, per month)`);
  const w = Math.min(28, Math.max(16, ...p.rows.map((x) => x.name.length)));
  const cut = (s) => (s.length > w ? s.slice(0, w - 3) + '...' : s);
  const at = 'at ' + times(p.spikeMultiplier);
  L.push(`  ${'Model'.padEnd(w)} ${'revenue'.padStart(13)} ${'margin'.padStart(8)} ${at.padStart(8)}` + (p.on === 'accounts' ? ` ${'losing'.padStart(7)} ${at.padStart(8)}` : ''));
  p.rows.forEach((x) => L.push(`  ${cut(x.name).padEnd(w)} ${money(x.normal.revenue).padStart(13)} ${m(x.normal.margin).padStart(8)} ${m(x.spike.margin).padStart(8)}` + (p.on === 'accounts' ? ` ${n(x.normal.losing).padStart(7)} ${n(x.spike.losing).padStart(8)}` : '')));
  p.lines.forEach((x) => L.push('  ' + x));
  L.push(`  To reach your ${pct(p.targetMargin)} target at normal usage:`);
  p.rows.forEach((x) => L.push(`    ${x.name}: ${x.forTarget.text}`));
  p.rows.filter((x) => !x.today && x.vsToday.rises.length && p.on === 'accounts').forEach((x) => L.push(`  Largest rises under ${x.name}: ${x.vsToday.rises.map((b) => `${b.name} ${money(b.from)} to ${money(b.to)}`).join('; ')}.`));
  p.notes.forEach((x) => L.push('  ' + x));
}

function render(r) {
  if (r.mode === 'free-tier-limit') {
    const L = ['', 'AAJ AI free-tier cost limit', '-'.repeat(66)];
    renderLimit(r.freeTierLimit, L);
    return L.join('\n');
  }
  const L = [];
  const n = r.normal, s = r.spike, b = r.breakEven;
  const per = r.plan.basis === 'seat' ? 'seat' : 'account';
  L.push('');
  L.push('AAJ AI inference cost & usage pricing');
  L.push('-'.repeat(66));
  L.push(`  ${sentenceCase(r.verdict.headline)}: ${r.verdict.body}`);
  L.push('');
  L.push('Inference cost');
  n.perTask.forEach((t) => L.push(`  ${t.name.padEnd(34)} ${money(t.costPerTask).padStart(10)} a task  x ${t.perActiveUser} = ${money(t.costPerActiveUser)} per active user`));
  L.push(`  Per active user: ${money(n.costPerUser)} a month (${Math.round(n.tasksPerUser)} tasks; ${money(n.avgCostPerTask)} average a task)`);
  L.push('');
  L.push(`One paid account, per month          normal (1x)    spike (${times(r.spikeMultiplier)})`);
  const row = (k, a, c) => L.push(`  ${k.padEnd(34)} ${a.padStart(12)}   ${c.padStart(12)}`);
  row('Plan revenue', money(n.base), money(s.base));
  row(`Overage revenue (${Math.round(n.overageTasks)} / ${Math.round(s.overageTasks)} tasks)`, money(n.overage), money(s.overage));
  row('Inference', money(-n.inference), money(-s.inference));
  row('Other variable costs', money(-n.other), money(-s.other));
  row('Margin before free tier', `${money(n.contribution)} ${pct(n.margin)}`, `${money(s.contribution)} ${pct(s.margin)}`);
  if (n.free) row('Free tier carried', money(-n.freeCarry), money(-s.freeCarry));
  row('All-in margin', `${money(n.allIn)} ${pct(n.allInMargin)}`, `${money(s.allIn)} ${pct(s.allInMargin)}`);
  L.push('');
  L.push('Break-evens');
  L.push(`  Break-even price: ${b.price.reachable ? money(b.price.price) + ' per ' + per + (b.price.coveredByOverage ? ' (overage alone covers costs)' : '') : 'not reachable'}`);
  L.push(`  Price for your ${pct(r.targetMargin)} target: ${b.targetPrice.reachable ? money(b.targetPrice.price) + ' per ' + per : 'not reachable: percentage costs plus the target reach 100%'}`);
  const u = b.usage;
  L.push(`  Account turns unprofitable: ${u.status === 'already' ? 'already, at any usage' : u.status === 'never' ? 'never: each extra task earns more than it costs' : 'at ' + times(u.multiplier) + ' normal usage (' + Math.round(u.tasksPerActiveUser) + ' tasks per active user a month)'}`);
  if (n.free) L.push(`  Free tier: ${money(n.free.monthlyCost)} a month, ${money(n.freeCarry)} per paid account`);
  const pu = r.perUnit;
  L.push(`  Cost to serve one ${per}: ${money(pu.costToServe)} a month at normal usage, ${money(pu.spike.costToServe)} at ${times(r.spikeMultiplier)} (inference, hosting${n.free ? ' and the free tier' : ''})`);
  if (pu.usageRevenue > 0 || pu.spike.usageRevenue > 0) L.push(`  Usage billed to one ${per} beyond the plan: ${money(pu.usageRevenue)} at normal usage, ${money(pu.spike.usageRevenue)} at ${times(r.spikeMultiplier)}`);
  if (r.levers.length) {
    L.push('');
    L.push('Biggest levers (all-in margin per account, per month)');
    r.levers.forEach((l, i) => L.push(`  ${i + 1}. ${l.label}: ${l.move} -> +${money(l.gain)} (${pct(l.marginAfter)} margin). ${l.caveat}`));
  }
  if (r.accounts) { L.push(''); renderAccounts(r, L); }
  if (r.pricingModels) { L.push(''); renderModels(r, L); }
  if (r.freeTierLimit) { L.push(''); renderLimit(r.freeTierLimit, L); }
  if (r.findings.length) {
    L.push('');
    L.push('Checks');
    r.findings.filter((f) => f.level === 'warn').forEach((f) => L.push(`  !  ${f.text}`));
    r.findings.filter((f) => f.level === 'note').forEach((f) => L.push(`  -  ${f.text}`));
  }
  return L.join('\n');
}

/* ─────────────────────────── cli ─────────────────────────── */

// Illustrative only: a fictional product, and example prices that are not quotes from any provider.
const DEMO = {
  today: '2026-10-10',
  plan: { basis: 'seat', price: 25, usersPerAccount: 8, activeShare: 0.75, includedTasks: 1500, overagePrice: 0.02 },
  models: [
    { name: 'Large model (example price, not a quote)', inputPerM: 4, outputPerM: 16, share: 0.4, checked: '2026-09-15' },
    { name: 'Small model (example price, not a quote)', inputPerM: 0.3, outputPerM: 1.2, share: 0.6, checked: '2026-05-20' },
  ],
  tasks: [
    { name: 'Meeting summary', perActiveUser: 60, inputTokens: 18000, outputTokens: 1200 },
    { name: 'Follow-up email draft', perActiveUser: 120, inputTokens: 2500, outputTokens: 500 },
    { name: 'Transcription (per meeting)', perActiveUser: 60, costPerTask: 0.03, checked: '2026-09-15' },
  ],
  freeTier: { users: 4000, activeShare: 0.35, usageShare: 0.3, capTasks: 40, paidAccounts: 120 },
  otherCosts: { hostingPerAccount: 6, supportPct: 0.04, paymentPct: 0.03 },
  targetMargin: 0.7,
  spikeMultiplier: 2.5,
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
    strictLimits(cfg, limitRules());
  } else {
    cfg = DEMO;
    console.log('(no config, so a demo: a fictional meeting-notes product; example prices, not quotes; one price is stale on purpose)');
  }
  try {
    console.log(render(build(cfg)));
  } catch (e) {
    if (!e.isInputError) throw e;
    console.error('error: ' + e.message);
    if (e.hint) console.error('       ' + e.hint);
    console.error('\nRun --help for the schema, or --demo for a worked example.');
    process.exit(1);
  }
}

// Number limits (AAJ engine audit, Dec 11, 2026). No number in the input may be larger than
// 1,000,000,000,000, or smaller than minus that: past it the arithmetic is not readable. A count
// named in limitRules().whole must be a whole number, and a field in limitRules().caps has its own
// limit. Anything else is refused by name. "list[]" is each item of a list; "*" is each key.
function limitRules() {
  return { whole: ['freeTier.users', 'freeTier.paidAccounts'] };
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

module.exports = { build, render, scenario, normalise, usageBreakEven, priceFor, freeTierLimit, accountsRead, sampleAccounts, sampleAccountsByType, pricingModelsRead, pctUp, DEMO, STALE_DAYS, DEFAULT_SPIKE, LEVER, ACC_TOP, ACC_MAX, ACC_FIELDS, PM_MAX, PM_TYPES, PM_FIELDS };
