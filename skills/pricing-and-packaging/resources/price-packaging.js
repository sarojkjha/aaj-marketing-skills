#!/usr/bin/env node
/**
 * price-packaging.js - AAJ pricing-and-packaging
 *
 * Models a tiered price list. Each tier has a monthly price and the number of
 * customers on it. The free Pricing & ARPU Modeler on aajconsult.com runs this
 * same code, so the agent and the web tool give the same numbers.
 *
 * It returns:
 *   MRR and ARR     monthly recurring revenue across the tiers, and 12 times it
 *   blended ARPU    MRR / customers; with a free tier, ARPU across paying customers too
 *   revenue mix     each tier's share of MRR, beside its share of customers
 *   price ladder    each tier's price against the tier below it
 *   anchor check    the top tier against the second-highest (called weak under
 *                   1.5x: this engine's rule of thumb, not a published benchmark)
 *   gross margin    per tier and blended, when you give a cost to serve
 *   what if         MRR, ARR and ARPU before and after a change you describe, and for
 *                   each price change how many customers the tier can lose (or must
 *                   gain) to earn what it earns today
 *   models compared flat, per-seat, usage and tiered pricing side by side for the same
 *                   customers: revenue per customer, MRR, ARR, gross profit, margin, the
 *                   margin target and the change against today
 *   price increase  an increase rolled through renewals over 12 months: MRR, ARR, cash and
 *                   gross profit against today's prices, month by month, with the break-even
 *                   extra churn and cases at half and one and a half times yours
 *   spreadsheet     --csv prints a CSV with the formulas in it, for Excel or Google Sheets
 *
 * Usage:
 *   node price-packaging.js --demo                 # worked example (Example Co. is fictional)
 *   node price-packaging.js '<json>'               # your input as one JSON argument
 *   node price-packaging.js --input=tiers.json     # or from a file
 *   add --json for the result as JSON, or --csv for the spreadsheet; --help prints this text
 *   one input a run: the demo, a file or one JSON argument
 *
 * Input JSON:
 *   {
 *     "tiers": [                       required, 1 to 20 tiers, each with its own name
 *       { "name": "Starter",           required, one line of up to 80 characters
 *         "price": 29,                 required, 0 or more, in dollars: the list price for one
 *                                      month, per customer, or per seat when "seats" is given
 *         "customers": 600,            required, a whole number, 0 or more
 *         "seats": 4,                  optional, 1 or more: average seats a customer on this
 *                                      tier pays for. Giving it makes "price" a per-seat price
 *         "usage": 12,                 optional, 0 or more: average usage revenue per customer
 *                                      per month, on top of the plan price
 *         "annualShare": 40,           optional, 0 to 100: percent of this tier's customers
 *                                      who pay yearly
 *         "annualDiscount": 20,        optional, 0 to under 100: this tier's discount for
 *                                      paying yearly, in place of the top-level one
 *         "cost": 6 }                  optional, 0 or more: cost to serve one customer for a month
 *     ],
 *     "annualDiscount": 17,            optional, 0 to under 100: percent off the list price for
 *                                      paying yearly
 *     "targetMargin": 80,              optional, 0 to under 100: your gross margin target. A tier
 *                                      with a cost then gets a floor, the least one customer must
 *                                      bring in a month to meet it: cost / (1 - target)
 *     "scenario": {                    optional: a change to test against today
 *       "tiers": [ { "name": "Growth", "price": 119, "customerChange": -20 } ],
 *                                      a new price, a change in customers (minus for customers
 *                                      who leave, plus for customers who join), or both
 *       "moves": [ { "from": "Starter", "to": "Growth", "customers": 30 } ]
 *                                      customers who change tier
 *     },
 *     "compare": {                     optional: other pricing models for the same customers
 *       "flat": { "price": 79 },                          one price a customer
 *       "perSeat": { "price": 15, "seats": 5 },           a price a seat, average seats a customer
 *       "usage": { "unitPrice": 0.02, "units": 3000, "platformFee": 20 },
 *                                      a price a unit, units a customer a month, an optional fee
 *       "tiered": { "tiers": [ { "name": "Basic", "price": 39, "share": 60 } ] },
 *                                      prices and the share of customers on each (any total)
 *       "customers": 1000,             optional: default, today's paying customers
 *       "cost": 8,                     optional: cost to serve a customer a month; default, the
 *                                      average of today's paying tiers when each has a cost
 *       "annualShare": 30,             optional: default, today's share paying yearly
 *       "annualDiscount": 17           optional: default, the top-level one
 *     },
 *     "increase": {                    optional: a price increase rolled through renewals
 *       "percent": 10,                 required, above 0 and up to 100: on the plan price, not usage
 *       "tiers": ["Growth"],           optional: the tiers it applies to; default every paid tier
 *       "eligible": 100,               optional: percent of those customers offered it
 *       "start": 1,                    optional, 1 to 12: the month the rollout starts
 *       "grandfather": 0,              optional, 0 to 12: months after the start before repricing
 *       "churn": 2,                    optional: monthly logo churn, at any price
 *       "extraChurn": 5 }              optional: percent of customers offered it who leave
 *   }
 *
 * How the price increase is read:
 *   Monthly payers move to the new price in the repricing month (start + grandfather). Annual
 *   payers renew evenly across the year, a twelfth a month, and move at their first renewal on or
 *   after it; they pay a year at renewal, so cash moves in steps. Baseline churn hits both cases
 *   alike; annual payers take a year of it at renewal. Extra churn hits only the customers offered
 *   the new price, once. Counts are expected values. The break-even is the share of the customers
 *   offered the increase who can leave before it earns less than they earn today.
 *
 * How each tier is read:
 *   list price per customer = price x seats (seats is 1 when not given)
 *   plan revenue per customer = list price x (1 - annual share x annual discount)
 *   revenue per customer = plan revenue + usage
 *   tier MRR = customers x revenue per customer
 * Percentages are given as percentages: 20 for 20%, not 0.2.
 * Dollar figures are rounded to the cent, and cents are printed only when there are any.
 *
 * No customers yet? Enter your estimated mix as counts per 100 customers (60, 30, 10)
 * and treat the result as an assumption: MRR then reads per 100 customers.
 *
 * Deterministic. No network calls, no AI calls, nothing written. No dependencies.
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


"use strict";

/* aaj:core:begin - the pricing model and input checks. The free Pricing & ARPU Modeler on
   aajconsult.com embeds this block verbatim; the site's verify script checks it byte for byte. */

// Where this engine draws its lines. The two ratios are AAJ's rules of thumb, not benchmarks.
const ANCHOR_MIN = 1.5;   // top tier against the tier below: under this the anchor is called weak
const ARPU_LIFT = 1.6;    // ARPU against the entry tier: at or over this the mix is said to lift revenue
const FEW_TIERS = 3;      // fewer tiers than this: no middle tier to compare against
const MANY_TIERS = 5;     // more tiers than this: flagged as harder to read
const MAX_TIERS = 20;
const NAME_MAX = 80;       // a tier name is one line of up to this many characters
const MAX_FIGURE = 1e12;  // a result with a figure at or past this is refused: cents would no longer be exact
const TIER_FIELDS = ["name", "price", "customers", "seats", "usage", "annualShare", "annualDiscount", "cost"];
const TOP_FIELDS = ["tiers", "annualDiscount", "targetMargin", "scenario", "compare", "increase"];
const EPS = 1e-9;         // slack when comparing two figures that should be equal
const SEARCH_STEPS = 16;  // the most whole customers a break-even is stepped from its first guess

// Rounds to d places, the half away from zero, as a person would. A figure that is exactly on the
// half (10,286.955) can sit a hair under it once it is stored in binary, so a hair is allowed for.
function round(n, d) {
  const f = Math.pow(10, d), v = Math.abs(n) * f;
  const r = Math.round(v + Math.max(1e-7, v * 1e-14)) / f;
  return n < 0 && r !== 0 ? -r : r;
}
function pct(part, whole) { return whole > 0 ? round((part / whole) * 100, 1) : 0; }
function fmtInt(n) { return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ","); }
function fmtNum(n) {
  const r = round(Math.abs(n), 2), whole = Math.floor(r + EPS), cents = Math.round((r - whole) * 100);
  return (n < 0 && r > 0 ? "-" : "") + fmtInt(whole) + (cents ? "." + (cents < 10 ? "0" : "") + cents : "");
}
// A plain number with up to two decimals and no padding: 5, 4.5, 33.33.
function fmtPlain(n) {
  const r = round(Math.abs(n), 2), whole = Math.floor(r + EPS), frac = round(r - whole, 2);
  return (n < 0 && r > 0 ? "-" : "") + fmtInt(whole) + (frac ? String(frac).slice(1) : "");
}
// Dollars with cents only when there are any: $91, $72.47, $1,234.50.
function usd(n) { if (!isFinite(n)) n = 0; const s = fmtNum(n); return s.charAt(0) === "-" ? "-$" + s.slice(1) : "$" + s; }
function times(n) { return fmtPlain(n) + "x"; }   // a multiple: 2.9x, 3x, 3,411.9x
// A figure printed beside the line it is judged against must fall on the side the judgement fell on. It is rounded to
// one decimal as usual. A figure under the line that would round onto it is given to two decimals and held under
// the line: 1.594 against 1.6 is 1.59, never 1.6, and 79.96% against an 80% target is 79.96%. A figure on or over a
// line that it would round under is raised the same way. "under" is the judgement, where one was made elsewhere.
function beside(x, line, under) {
  const r = round(x, 1), two = round(x, 2), low = under === undefined ? x < line - EPS : under;
  if (low) return r < line ? r : (two < line ? two : (Math.ceil(line * 100 - EPS) - 1) / 100);
  return r >= line ? r : (two >= line ? two : Math.ceil(line * 100 - EPS) / 100);
}
// A figure that is over or under another, printed strictly on its own side with as few decimals as that takes:
// 33.33 beside 33.3, never 33.3 again.
function apart(x, line) {
  for (let d = 1; d <= 4; d++) { const v = round(x, d); if (x < line ? v < line : v > line) return v; }
  return x;
}
// One price against another, as a multiple. Every step is printed the way the anchor check prints the top one, so
// the Step column, the ladder and the anchor line never show one step as both 1.5x and 1.49x.
function stepOf(a, b) { return beside(a / b, ANCHOR_MIN); }
// A margin for print. With a target it falls on the side its judgement fell on; a tier that costs more than it
// earns never prints as 0%.
function marginOf(cost, earns, target, under) {
  const m = (1 - cost / earns) * 100;
  const shown = target !== null && target !== undefined ? beside(m, target, under) : round(m, 1);
  return m < -EPS && shown >= 0 ? beside(m, 0) : shown;
}
// An amount that is under another, in words that say so even when both round to the same cent.
function usdUnder(a, b) {
  if (usd(a) !== usd(b)) return usd(a);
  const cut = Math.floor(a * 100 + EPS) / 100;
  return usd(cut) !== usd(b) ? usd(cut) : "just under " + usd(b);
}
// A percentage for a sentence: a change too small to show to one decimal is said to be that, not 0%.
function pctText(p) { const r = round(p, 1); return p > 0 && r === 0 ? "under 0.1" : String(r); }
// A change in percent for a table, signed. One too small to show to one decimal says so: it is not 0%.
function pctChange(p, moved) { return p === 0 && moved ? "under 0.1" : (p > 0 ? "+" : p < 0 ? "-" : "") + Math.abs(p); }
// A name or a key someone typed, for a message: one line, cut at NAME_MAX.
function clean(v) {
  const t = String(v).slice(0, 4000).replace(/[\s\u0000-\u001f\u007f-\u009f]+/g, " ").trim();
  return t.length > NAME_MAX ? t.slice(0, NAME_MAX) + "…" : t;
}
function plural(n, one, many) { return fmtInt(n) + " " + (n === 1 ? one : many); }
function isNum(v) { return typeof v === "number" && isFinite(v); }
function nameKey(v) { return String(v == null ? "" : v).trim().toLowerCase(); }

// One tier, as the model reads it. Old inputs are still read: a missing number is 0.
function readTier(t, cfg) {
  t = t || {};
  const price = Number(t.price) || 0;
  const customers = Number(t.customers != null ? t.customers : t.mixPct) || 0;
  const seats = isNum(t.seats) && t.seats > 0 ? t.seats : null;
  const usage = isNum(t.usage) && t.usage > 0 ? t.usage : 0;
  const annualShare = isNum(t.annualShare) ? t.annualShare : 0;
  const annualDiscount = isNum(t.annualDiscount) ? t.annualDiscount : (cfg && isNum(cfg.annualDiscount) ? cfg.annualDiscount : 0);
  const cost = isNum(t.cost) ? t.cost : null;
  const list = price * (seats === null ? 1 : seats);
  const off = (annualShare * annualDiscount) / 10000;   // share x discount, both given as percentages
  const perCustomer = list * (1 - off) + usage;
  return {
    name: (t.name && String(t.name).trim()) || "(tier)",
    price: price, customers: customers, seats: seats, unit: seats === null ? "account" : "seat",
    usage: usage, annualShare: annualShare, annualDiscount: annualDiscount, cost: cost,
    list: list, perCustomer: perCustomer, revenue: customers * perCustomer,
    discountCost: customers * list * off, usageRevenue: customers * usage,
    annualCustomers: customers * annualShare / 100
  };
}

function analyze(cfg) {
  cfg = cfg || {};
  const tiers = (cfg.tiers || []).map((t) => readTier(t, cfg));
  const target = isNum(cfg.targetMargin) ? cfg.targetMargin : null;

  // The ladder compares the prices as listed when every tier is priced the same way. When some
  // are per seat and some per account, it compares what one customer pays at list.
  // (A tier with no price has no unit to speak of, so it does not make the list mixed.)
  const units = tiers.reduce((u, t) => (t.price > 0 && u.indexOf(t.unit) < 0 ? u.concat(t.unit) : u), []);
  const basis = units.length > 1 ? "customer" : (units[0] === "seat" ? "seat" : "price");
  tiers.forEach((t) => { t.step = basis === "customer" ? t.list : t.price; });
  const sorted = tiers.map((t, i) => ({ t: t, i: i })).sort((a, b) => (a.t.step - b.t.step) || (a.i - b.i)).map((x) => x.t);

  const totalCustomers = tiers.reduce((s, t) => s + t.customers, 0);
  const totalRevenue = tiers.reduce((s, t) => s + t.revenue, 0);
  const payingCustomers = tiers.reduce((s, t) => s + (t.perCustomer > 0 ? t.customers : 0), 0);
  const freeCustomers = totalCustomers - payingCustomers;
  const blendedARPU = totalCustomers > 0 ? totalRevenue / totalCustomers : 0;
  const paidARPU = payingCustomers > 0 ? totalRevenue / payingCustomers : 0;
  const discountCost = tiers.reduce((s, t) => s + t.discountCost, 0);
  const usageRevenue = tiers.reduce((s, t) => s + t.usageRevenue, 0);
  const annualCustomers = tiers.reduce((s, t) => s + t.annualCustomers, 0);
  const listPlanRevenue = tiers.reduce((s, t) => s + t.customers * t.list, 0);

  // The entry tier is the cheapest one with a price. A free tier sits below the ladder.
  const priced = sorted.filter((t) => t.step > 0);
  const entry = priced.length ? priced[0] : null;
  const top = sorted.length && sorted[sorted.length - 1].step > 0 ? sorted[sorted.length - 1] : null;
  const second = sorted.length >= 2 ? sorted[sorted.length - 2] : null;

  const enriched = sorted.map((t, i) => {
    const prev = i > 0 ? sorted[i - 1] : null;
    const hasCost = t.cost !== null;
    const floor = hasCost && target !== null && t.perCustomer > 0 ? t.cost / (1 - target / 100) : null;
    const under = floor !== null && t.perCustomer < floor - EPS;
    return {
      name: t.name, price: t.price, customers: t.customers, revenue: round(t.revenue, 2),
      revenueShare: pct(t.revenue, totalRevenue),
      customerShare: pct(t.customers, totalCustomers),
      stepMultiple: (prev && prev.step > 0) ? stepOf(t.step, prev.step) : null,
      multipleVsEntry: (entry && t.step > 0) ? stepOf(t.step, entry.step) : null,
      unit: t.unit, seats: t.seats, usage: t.usage,
      annualShare: t.annualShare, annualDiscount: t.annualShare > 0 ? t.annualDiscount : 0,
      listPerCustomer: round(t.list, 2),
      // under its floor by a fraction of a cent: cut to the cent, so the table does not show the two as equal
      revenuePerCustomer: under && round(t.perCustomer, 2) >= round(floor, 2) ? Math.floor(t.perCustomer * 100 + EPS) / 100 : round(t.perCustomer, 2),
      cost: t.cost,
      grossProfit: hasCost ? round(t.revenue - t.customers * t.cost, 2) : null,
      marginPct: hasCost && t.perCustomer > 0 ? marginOf(t.cost, t.perCustomer, target, floor === null ? undefined : under) : null,
      floor: floor === null ? null : round(floor, 2),
      belowFloor: floor === null ? null : under
    };
  });

  const steps = [];
  for (let i = 1; i < sorted.length; i++) {
    steps.push({
      from: sorted[i - 1].name, to: sorted[i].name,
      multiple: sorted[i - 1].step > 0 ? stepOf(sorted[i].step, sorted[i - 1].step) : null
    });
  }
  const anchorMultiple = top && second && second.step > 0 ? stepOf(top.step, second.step) : null;
  const topVsEntry = top && entry ? stepOf(top.step, entry.step) : null;

  const order = (key) => enriched.map((t, i) => ({ t: t, i: i })).sort((a, b) => (b.t[key] - a.t[key]) || (a.i - b.i)).map((x) => x.t);
  const byRevenue = order("revenue"), byCustomers = order("customers");
  const topRevenueDriver = byRevenue[0] ? { name: byRevenue[0].name, revenueShare: byRevenue[0].revenueShare } : null;
  const largestCustomerTier = byCustomers[0] ? { name: byCustomers[0].name, customerShare: byCustomers[0].customerShare } : null;
  const entryRow = entry ? enriched[sorted.indexOf(entry)] : null;
  // Tiers level on revenue to the cent share the lead: none of them is "the" revenue engine.
  const leaders = byRevenue.length && byRevenue[0].revenue > 0 ? byRevenue.filter((t) => Math.abs(t.revenue - byRevenue[0].revenue) < 0.005) : [];
  const entryLeads = !!entryRow && (leaders.length ? leaders.indexOf(entryRow) >= 0 : byRevenue[0] === entryRow), entryIsLargest = !!entryRow && byCustomers[0] === entryRow;
  const entryRevenueShare = entryRow ? entryRow.revenueShare : 0;
  const topRevenueShare = enriched.length ? enriched[enriched.length - 1].revenueShare : 0;

  const arpuForEntry = freeCustomers > 0 ? paidARPU : blendedARPU;
  const summary = {
    tierCount: tiers.length,
    totalCustomers: totalCustomers, totalRevenue: round(totalRevenue, 2),
    blendedARPU: round(blendedARPU, 2),
    entryPrice: entry ? entry.price : 0, topPrice: top ? top.price : 0,
    arpuVsEntry: entry ? beside(arpuForEntry / entry.list, ARPU_LIFT) : null,
    mrr: round(totalRevenue, 2), arr: round(totalRevenue * 12, 2),
    payingCustomers: payingCustomers, freeCustomers: freeCustomers, paidARPU: round(paidARPU, 2),
    annualCustomers: round(annualCustomers, 0), discountCost: round(discountCost, 2),
    discountShare: pct(discountCost, listPlanRevenue),
    usageRevenue: round(usageRevenue, 2), usageShare: pct(usageRevenue, totalRevenue)
  };

  // Gross margin, from the costs given. The blended figure needs a cost on every tier with customers.
  const costed = tiers.filter((t) => t.cost !== null);
  let margin = null;
  if (costed.length) {
    const complete = tiers.every((t) => t.cost !== null || t.customers === 0);
    const cost = costed.reduce((s, t) => s + t.customers * t.cost, 0);
    margin = {
      complete: complete, target: target, cost: round(cost, 2),
      grossProfit: complete ? round(totalRevenue - cost, 2) : null,
      marginPct: complete && totalRevenue > 0 ? marginOf(cost, totalRevenue, target) : null
    };
  }

  // No customers on any tier means no mix to read: no advice at all for an empty model.
  const insights = [], flags = [];
  const has = totalCustomers > 0;
  if (has && summary.arpuVsEntry) {
    const entryText = entry.unit === "seat"
      ? "the " + usd(entry.list) + " a customer on your entry tier pays at list (" + fmtPlain(entry.seats) + (entry.seats === 1 ? " seat" : " seats") + " at " + usd(entry.price) + ")"
      : "your entry price of " + usd(entry.price);
    const lead = freeCustomers > 0 ? "ARPU across paying customers is " + usd(paidARPU) : "Blended ARPU is " + usd(blendedARPU);
    if (priced.length < 2) insights.push(lead + ".");   // one priced tier: no ladder to compare against
    else if (arpuForEntry < entry.list - EPS) insights.push(lead + ", under " + entryText + ".");
    else insights.push(lead + ", " + times(summary.arpuVsEntry) + " " + entryText + ". " +
      (summary.arpuVsEntry >= ARPU_LIFT ? "Your mix lifts revenue well above the entry tier." : "That is close to the entry tier: either most customers sit low on the ladder, or the tiers are priced close together.") +
      " (" + times(ARPU_LIFT) + " is AAJ's rule of thumb, not a benchmark.)");
  }
  if (has && freeCustomers > 0) {
    insights.push(fmtInt(freeCustomers) + " of " + plural(totalCustomers, "account", "accounts") + " " + (freeCustomers === 1 ? "pays" : "pay") + " nothing (" +
      pct(freeCustomers, totalCustomers) + "%). Across every account, ARPU is " + usd(blendedARPU) + ".");
  }
  if (has && topRevenueDriver && enriched.filter((t) => t.revenue > 0).length > 1) {
    if (leaders.length > 1) insights.push("No single tier leads on revenue: " + listWords(leaders.map((t) => '"' + t.name + '"')) + " each bring in " + topRevenueDriver.revenueShare + "%.");
    else insights.push('Your revenue engine is the "' + topRevenueDriver.name + '" tier at ' + topRevenueDriver.revenueShare + "% of revenue.");
  }
  if (has && totalRevenue > 0 && priced.length >= 2) {
    if (entryLeads) {
      const cheapest = "your cheapest " + (sorted[0] !== entry ? "paid " : "") + "tier";
      flags.push("entry-heavy");
      insights.push((entryRevenueShare > 50 ? "Most of your revenue comes from " + cheapest + " (" + entryRevenueShare + "%)" : cheapest.charAt(0).toUpperCase() + cheapest.slice(1) + (leaders.length > 1 ? " brings in as much revenue as any other tier (" : " brings in more revenue than any other tier (") + entryRevenueShare + "%)") +
        ". In AAJ's view, look at the upgrade path and whether your value metric gives customers a reason to move up.");
    } else if (entryIsLargest && entryRevenueShare < largestCustomerTier.customerShare) {
      insights.push(largestCustomerTier.customerShare + "% of customers sit on your entry tier, but it brings in only " + entryRevenueShare + "% of revenue. In AAJ's view, that gap is where to look for expansion.");
    }
  }
  if (has && anchorMultiple !== null) {
    const how = basis === "customer" ? " The two are compared on what one customer pays at list, because some tiers are priced per seat and some per account." : "";
    if (anchorMultiple < ANCHOR_MIN) {
      flags.push("weak-anchor");
      insights.push("Your top tier is only " + times(anchorMultiple) + " the tier below it, under the " + times(ANCHOR_MIN) + " this engine uses as its rule of thumb for an anchor. In AAJ's view, a higher top tier makes the middle tiers look more reasonable; test it rather than assume it." + how);
    } else {
      insights.push("Your top tier is " + times(anchorMultiple) + " the tier below, at or above the " + times(ANCHOR_MIN) + " this engine uses as its rule of thumb for an anchor." + how);
    }
  }
  if (has && summary.tierCount > 0 && summary.tierCount < FEW_TIERS) {
    flags.push("few-tiers");
    insights.push("You have " + summary.tierCount + " tier" + (summary.tierCount !== 1 ? "s" : "") + "; with fewer than three, buyers have no middle tier to compare against.");
  } else if (has && summary.tierCount > MANY_TIERS) {
    flags.push("many-tiers");
    insights.push("You have " + summary.tierCount + " tiers. In AAJ's view, more than four or five makes the choice harder to read; check where buyers stall before adding another.");
  }
  if (has && discountCost > 0) {
    insights.push("About " + plural(summary.annualCustomers, "customer pays", "customers pay") + " yearly. The annual discount gives up " + usd(discountCost) +
      " a month against list prices, " + summary.discountShare + "% of plan revenue at list.");
  }
  if (has && usageRevenue > 0) {
    insights.push("Usage brings in " + usd(usageRevenue) + " a month, " + summary.usageShare + "% of revenue.");
  }
  if (has && margin) {
    sorted.forEach((t) => {
      if (t.cost === null || t.customers === 0) return;
      if (t.perCustomer <= 0) {
        if (t.cost > 0) insights.push('"' + t.name + '" earns nothing and costs ' + usd(t.customers * t.cost) + " a month to serve (" + plural(t.customers, "customer", "customers") + " at " + usd(t.cost) + ").");
      } else if (t.perCustomer < t.cost - EPS) {
        flags.push("loses-money");
        insights.push('"' + t.name + '" costs more to serve than it earns: ' + usd(t.cost) + " a customer against " + usdUnder(t.perCustomer, t.cost) + ".");
      } else if (target !== null && t.perCustomer < t.cost / (1 - target / 100) - EPS) {
        flags.push("below-floor");
        insights.push('"' + t.name + '" is under your ' + fmtPlain(target) + "% margin target: it earns " + usdUnder(t.perCustomer, t.cost / (1 - target / 100)) + " a customer and the target needs " + usd(t.cost / (1 - target / 100)) + " at a cost of " + usd(t.cost) + ".");
      }
    });
    if (margin.complete && margin.marginPct !== null) {
      insights.push("Gross margin across the tiers is " + margin.marginPct + "%: " + usd(totalRevenue - margin.cost) + " a month after " + usd(margin.cost) + " to serve.");
    } else if (!margin.complete) {
      insights.push("Give a cost for every tier with customers to see the gross margin across the tiers.");
    }
  }

  const result = {
    summary: summary,
    tiers: enriched,
    ladder: { basis: basis, steps: steps, anchorMultiple: anchorMultiple, topVsEntry: topVsEntry },
    concentration: { topRevenueDriver: topRevenueDriver, revenueLeaders: leaders.map((t) => t.name), largestCustomerTier: largestCustomerTier, entryRevenueShare: entryRevenueShare, topRevenueShare: topRevenueShare },
    margin: margin,
    flags: flags.filter((f, i) => flags.indexOf(f) === i),
    insights: insights,
    scenario: null
  };
  if (cfg.scenario) result.scenario = whatIf(cfg, result);
  if (cfg.compare) result.compare = compareModels(cfg, result);
  if (cfg.increase) result.increase = priceIncrease(cfg, result);
  return result;
}

// The tiers after the scenario: its price changes, its customers who leave or join, then its moves.
function scenarioTiers(cfg) {
  const sc = cfg.scenario || {}, by = {};
  const next = cfg.tiers.map((t) => { const c = Object.assign({}, t); by[nameKey(t.name)] = c; return c; });
  const log = {};
  cfg.tiers.forEach((t) => { log[nameKey(t.name)] = { change: 0, out: 0, into: 0, price: null }; });
  (sc.tiers || []).forEach((s) => {
    const k = nameKey(s.name);
    if (isNum(s.price)) { log[k].price = s.price; by[k].price = s.price; }
    if (isNum(s.customerChange)) { log[k].change = s.customerChange; by[k].customers += s.customerChange; }
  });
  (sc.moves || []).forEach((m) => {
    const f = nameKey(m.from), t = nameKey(m.to);
    by[f].customers -= m.customers; log[f].out += m.customers;
    by[t].customers += m.customers; log[t].into += m.customers;
  });
  return { tiers: next, log: log };
}

// A tier of n customers earning r0 each today, at r1 each after a price change. The whole-number
// answers are checked against the revenue itself, so a count that lands exactly on the line stays on it.
function canLose(n, r0, r1) {      // the most customers who can leave with the tier still earning n x r0
  const need = n * r0 * (1 - 1e-12);
  let x = Math.max(0, Math.min(n, Math.floor(n * (1 - r0 / r1))));
  // The first guess is out by a step or two at most. The search is capped, so a count too large to step by one
  // (past 2^53, where x + 1 is x) ends here and not never.
  for (let k = 0; k < SEARCH_STEPS && x < n && (n - x - 1) * r1 >= need; k++) x++;
  for (let k = 0; k < SEARCH_STEPS && x > 0 && (n - x) * r1 < need; k++) x--;
  return x;
}
function mustGain(n, r0, r1) {     // the fewest extra customers for the tier to earn n x r0 again
  const need = n * r0 * (1 - 1e-12), y0 = n * (r0 / r1 - 1);
  if (!(y0 < MAX_FIGURE)) return y0;   // past what this engine counts: the input check refuses it
  let y = Math.max(0, Math.ceil(y0));
  for (let k = 0; k < SEARCH_STEPS && y > 0 && (n + y - 1) * r1 >= need; k++) y--;
  for (let k = 0; k < SEARCH_STEPS && (n + y) * r1 < need; k++) y++;
  return y;
}

function whatIf(cfg, before) {
  const sc = scenarioTiers(cfg);
  const rest = {};
  TOP_FIELDS.forEach((k) => { if (["scenario", "tiers", "compare", "increase"].indexOf(k) < 0 && cfg[k] !== undefined) rest[k] = cfg[k]; });
  const after = analyze(Object.assign({}, rest, { tiers: sc.tiers }));
  const b = before.summary, a = after.summary;
  const side = (r) => ({
    mrr: r.summary.mrr, arr: r.summary.arr, arpu: r.summary.blendedARPU, customers: r.summary.totalCustomers,
    grossProfit: r.margin ? r.margin.grossProfit : null   // null when a tier with customers has no cost
  });
  const rows = cfg.tiers.map((t, i) => {
    const t0 = readTier(t, cfg), t1 = readTier(sc.tiers[i], cfg), l = sc.log[nameKey(t.name)];
    return {
      name: t0.name, priceBefore: t0.price, priceAfter: t1.price,
      customersBefore: t0.customers, customersAfter: t1.customers,
      perCustomerBefore: round(t0.perCustomer, 2), perCustomerAfter: round(t1.perCustomer, 2),
      mrrBefore: round(t0.revenue, 2), mrrAfter: round(t1.revenue, 2),
      customerChange: l.change, movedOut: l.out, movedIn: l.into, unit: t0.unit, _0: t0, _1: t1, _priced: l.price !== null
    };
  });

  // For each new price: how many customers the tier can lose, or must gain, to earn what it earns today.
  const priceChanges = [], changed = [];
  rows.forEach((r) => {
    if (!r._priced || r.priceAfter === r.priceBefore) return;
    const r0 = r._0.perCustomer, r1 = r._1.perCustomer, n = r.customersBefore, up = r.priceAfter > r.priceBefore;
    const c = { name: r.name, from: r.priceBefore, to: r.priceAfter, direction: up ? "increase" : "decrease",
      changePct: r.priceBefore > 0 ? round(Math.abs(r.priceAfter / r.priceBefore - 1) * 100, 1) : null,
      customers: n, breakEvenCustomers: null, breakEvenPct: null };
    if (r1 > 0) {
      c.breakEvenCustomers = up ? canLose(n, r0, r1) : mustGain(n, r0, r1);
      c.breakEvenPct = round((up ? 1 - r0 / r1 : r0 / r1 - 1) * 100, 1);
    }
    priceChanges.push(c); changed.push(r);
  });

  const moved = (cfg.scenario.moves || []).reduce((s, m) => s + m.customers, 0);
  const readout = [];
  const dm = a.mrr - b.mrr;
  const empty = a.totalCustomers === 0 && b.totalCustomers === 0;
  if (empty) readout.push("There are no customers on any tier, before or after, so the scenario changes nothing yet.");
  else if (Math.abs(dm) < 0.005) readout.push("MRR stays at " + usd(b.mrr) + ", and ARR at " + usd(b.arr) + ".");
  else readout.push("MRR goes from " + usd(b.mrr) + " to " + usd(a.mrr) + " (" + (dm > 0 ? "up " : "down ") + usd(Math.abs(dm)) + (b.mrr > 0 ? ", " + pctText(Math.abs(dm) / b.mrr * 100) + "%" : "") + "). ARR goes from " + usd(b.arr) + " to " + usd(a.arr) + ".");
  if (!empty) readout.push("Blended ARPU " + (a.blendedARPU === b.blendedARPU ? "stays at " + usd(b.blendedARPU) : "goes from " + usd(b.blendedARPU) + " to " + usd(a.blendedARPU)) + ", with " +
    (a.totalCustomers === b.totalCustomers ? "the same " + plural(b.totalCustomers, "customer", "customers") : plural(a.totalCustomers, "customer", "customers") + " against " + fmtInt(b.totalCustomers) + " today") + ".");
  priceChanges.forEach((c, i) => {
    if (empty) return;
    const row = changed[i];
    const per = row.unit === "seat" ? " a seat" : "";
    const head = '"' + c.name + '" at ' + usd(c.to) + per + ", " + (c.direction === "increase" ? "up" : "down") + " from " + usd(c.from) + (c.changePct !== null ? " (" + (c.changePct === 0 ? "under 0.1" : c.changePct) + "%)" : "") + ": ";
    const ends = " In this scenario it ends with " + plural(row.customersAfter, "customer", "customers") + " and " + usd(row.mrrAfter) + " a month, against " + usd(row.mrrBefore) + " today.";
    if (c.customers === 0) readout.push(head + "no customers are on this tier today, so there is nothing to lose or win back." + (row.customersAfter > 0 ? ends : ""));
    else if (c.direction === "increase" && c.breakEvenCustomers === 0) readout.push(head + "the tier earns at least what it earns today only if " + (c.customers === 1 ? "its one customer stays" : "none of its " + fmtInt(c.customers) + " customers leave") + "." + ends);
    else if (c.direction === "increase") readout.push(head + "the tier earns at least what it earns today if no more than " + fmtInt(c.breakEvenCustomers) + " of its " + plural(c.customers, "customer leaves", "customers leave") + " (the break-even is " + (c.breakEvenPct === 0 ? "under 0.1" : "about " + c.breakEvenPct) + "%)." + ends);
    else if (c.breakEvenCustomers === null) readout.push(head + "at this price no number of customers earns what the tier earns today." + ends);
    else readout.push(head + "the tier needs " + plural(c.breakEvenCustomers, "more customer", "more customers") + " than its " + fmtInt(c.customers) + " to earn what it earns today (the break-even is " + (c.breakEvenPct === 0 ? "under 0.1" : "about " + c.breakEvenPct) + "% more)." + ends);
  });
  if (moved > 0) readout.push(plural(moved, "customer changes", "customers change") + " tier. Each is counted as an average customer of the tier they move to.");
  const gb = side(before).grossProfit, ga = side(after).grossProfit;
  if (gb !== null && ga !== null) readout.push("Gross profit " + (ga === gb ? "stays at " + usd(gb) : "goes from " + usd(gb) + " to " + usd(ga)) + " a month.");

  return {
    before: side(before), after: side(after),
    change: { mrr: round(dm, 2), mrrPct: b.mrr > 0 ? round(dm / b.mrr * 100, 1) : null, arpu: round(a.blendedARPU - b.blendedARPU, 2), customers: a.totalCustomers - b.totalCustomers },
    tiers: rows.map((r) => { const o = Object.assign({}, r); delete o._0; delete o._1; delete o._priced; return o; }),
    priceChanges: priceChanges,
    afterTiers: after.tiers, afterLadder: after.ladder, afterFlags: after.flags,
    readout: readout
  };
}

// ---- pricing models side by side, for the same customers
// Each model is read the way a tier is: a list price for one customer a month, less the annual
// discount on the share who pay yearly, plus usage (which the discount does not touch).
const MODEL_FIELDS = { flat: ["price"], perSeat: ["price", "seats"], usage: ["unitPrice", "units", "platformFee"], tiered: ["tiers"] };
const MODEL_ORDER = ["flat", "perSeat", "usage", "tiered"];
const COMPARE_FIELDS = ["customers", "cost", "annualShare", "annualDiscount"].concat(MODEL_ORDER);
function modelOf(key, m) {
  if (key === "flat") return { label: "Flat price", list: m.price, usage: 0, detail: usd(m.price) + " a customer" };
  if (key === "perSeat") return { label: "Per seat", list: m.price * m.seats, usage: 0, detail: usd(m.price) + " a seat x " + fmtPlain(m.seats) + (m.seats === 1 ? " seat" : " seats") };
  if (key === "usage") {
    const fee = isNum(m.platformFee) ? m.platformFee : 0;
    return { label: "Usage", list: fee, usage: m.unitPrice * m.units,
      detail: (fee > 0 ? usd(fee) + " platform fee + " : "") + fmtPlain(m.units) + " units at " + (round(m.unitPrice, 2) === m.unitPrice ? usd(m.unitPrice) : "$" + String(m.unitPrice)) + " a unit" };
  }
  const total = m.tiers.reduce((s, t) => s + t.share, 0);
  const list = m.tiers.reduce((s, t) => s + t.share * t.price, 0) / total;
  return { label: "Tiered", list: list, usage: 0, detail: m.tiers.map((t) => t.name + " " + usd(t.price) + " (" + fmtPlain(round(t.share / total * 100, 1)) + "%)").join(", ") };
}
function compareModels(cfg, r) {
  const c = cfg.compare, s = r.summary, target = isNum(cfg.targetMargin) ? cfg.targetMargin : null;
  const tiers = (cfg.tiers || []).map((t) => readTier(t, cfg)).filter((t) => t.perCustomer > 0);
  const paying = s.payingCustomers;
  const customers = isNum(c.customers) ? c.customers : paying;
  // Defaults come from today's paying tiers: their average cost to serve (when every one with
  // customers has a cost) and the share of their customers who pay yearly.
  const costKnown = tiers.every((t) => t.cost !== null || t.customers === 0) && tiers.some((t) => t.cost !== null);
  const todayCost = costKnown && paying > 0 ? tiers.reduce((x, t) => x + t.customers * (t.cost || 0), 0) / paying : null;
  const cost = isNum(c.cost) ? c.cost : (todayCost === null ? null : round(todayCost, 2));
  const annualShare = isNum(c.annualShare) ? c.annualShare : (paying > 0 ? round(tiers.reduce((x, t) => x + t.annualCustomers, 0) / paying * 100, 2) : 0);
  const annualDiscount = isNum(c.annualDiscount) ? c.annualDiscount : (isNum(cfg.annualDiscount) ? cfg.annualDiscount : 0);
  const off = annualShare * annualDiscount / 10000;
  const floor = cost !== null && target !== null ? cost / (1 - target / 100) : null;
  const todayARPA = paying > 0 ? s.totalRevenue / paying : 0;
  const row = (arpa, list) => {
    const mrr = arpa * customers;
    return {
      listPerCustomer: list === null ? null : round(list, 2),
      revenuePerCustomer: floor !== null && arpa < floor - EPS && round(arpa, 2) >= round(floor, 2) ? Math.floor(arpa * 100 + EPS) / 100 : round(arpa, 2), mrr: round(mrr, 2), arr: round(mrr * 12, 2),
      grossProfit: cost === null ? null : round(mrr - cost * customers, 2),
      marginPct: cost === null || arpa <= 0 ? null : marginOf(cost, arpa, target, floor === null ? undefined : arpa < floor - EPS),
      clearsFloor: floor === null ? null : arpa >= floor - EPS,
      vsToday: todayARPA > 0 ? round((arpa / todayARPA - 1) * 100, 1) : null
    };
  };
  const today = paying > 0 ? Object.assign({ model: "today", label: "Today", detail: "your tiers, across paying customers" }, row(todayARPA, null)) : null;
  if (today) today.vsToday = null;
  const models = MODEL_ORDER.filter((k) => c[k] !== undefined).map((k) => {
    const m = modelOf(k, c[k]);
    return Object.assign({ model: k, label: m.label, detail: m.detail }, row(m.list * (1 - off) + m.usage, m.list));
  });
  const best = models.slice().sort((a, b) => b.mrr - a.mrr)[0];
  const readout = [];
  const who = plural(customers, "customer", "customers");
  if (!customers) readout.push("With no customers there is nothing to compare yet: give a customer count.");
  else {
    const tie = models.filter((m) => Math.abs(m.mrr - best.mrr) < 0.005);
    readout.push("For the same " + who + ", " + (models.length === 1 ? best.label.toLowerCase() + " brings in " : (tie.length > 1 ? listWords(tie.map((m) => m.label.toLowerCase())) + " bring in the most, " : best.label.toLowerCase() + " brings in the most, ")) +
      usd(best.mrr) + " a month" + (today ? (Math.abs(best.mrr - today.mrr) < 0.005 ? ", the same as today." : ", " + (best.mrr > today.mrr ? "up " : "down ") + usd(Math.abs(best.mrr - today.mrr)) + " from your " + usd(today.mrr) + " today.") : "."));
    if (floor !== null) {
      const under = models.filter((m) => m.clearsFloor === false), todayUnder = !!today && today.clearsFloor === false;
      readout.push("Your " + fmtPlain(target) + "% margin target needs " + usd(floor) + " a customer at a cost of " + usd(cost) + ". " +
        (under.length ? listWords(under.map((m, n) => (n ? m.label.toLowerCase() : m.label))) + (under.length === 1 ? " falls" : " fall") + " under it" + (todayUnder ? ", and so does today's pricing." : ".")
          : "Every model here clears it" + (todayUnder ? ", though today's pricing does not." : ".")));
    } else if (cost === null) readout.push("Give a cost to serve to see gross profit and margin for each model.");
    if (!isNum(c.customers) && s.freeCustomers > 0) readout.push(plural(s.freeCustomers, "account", "accounts") + " on a free tier " + (s.freeCustomers === 1 ? "is" : "are") + " left out: each model is read for the " + plural(customers, "paying customer", "paying customers") + ". Give \"customers\" to read it for another count.");
    if (off > 0) readout.push(fmtPlain(annualShare) + "% of customers pay yearly at " + fmtPlain(annualDiscount) + "% off, so each plan price is read " + fmtPlain(round(off * 100, 2)) + "% lower. Usage is not discounted.");
    readout.push("Every model keeps the same customers and the same usage. In AAJ's view, the model that wins on paper is a hypothesis: a model buyers dislike changes who buys and how much they use, which this does not show.");
  }
  return { customers: customers, cost: cost === null ? null : round(cost, 2), annualShare: annualShare, annualDiscount: annualDiscount, target: target,
    floor: floor === null ? null : round(floor, 2), today: today, models: models, best: customers ? best.model : null, readout: readout };
}

// ---- a price increase rolled through renewals over 12 months
// Monthly payers move to the new price in the repricing month (the start month plus any
// grandfather months). Annual payers renew evenly across the year, one twelfth a month, and move
// at their first renewal on or after it. Baseline churn hits both cases alike; extra churn hits
// only the customers who are offered the new price, once, when they are offered it. The increase
// is on the plan price, not on usage. Counts are expected values, so they can be fractions.
const INCREASE_FIELDS = ["percent", "tiers", "eligible", "start", "grandfather", "churn", "extraChurn"];
const MONTHS = 12;
function rollout(cfg, extra) {
  const inc = cfg.increase, i = inc.percent / 100, x = extra / 100;
  const s = 1 - (isNum(inc.churn) ? inc.churn : 0) / 100;
  const e = (isNum(inc.eligible) ? inc.eligible : 100) / 100;
  const R = (isNum(inc.start) ? inc.start : 1) + (isNum(inc.grandfather) ? inc.grandfather : 0);
  const named = Array.isArray(inc.tiers) && inc.tiers.length ? inc.tiers.map(nameKey) : null;
  const tiers = (cfg.tiers || []).map((t) => readTier(t, cfg));
  const m = [];
  for (let t = 1; t <= MONTHS; t++) m.push({ month: t, onNew: 0, mrrBase: 0, mrr: 0, cashBase: 0, cash: 0, costBase: 0, cost: 0 });
  let offered = 0, lost = 0, lostRevenue = 0, waiting = 0, r0sum = 0, r1sum = 0;
  tiers.forEach((tier) => {
    const n = tier.customers, a = tier.annualShare / 100, d = tier.annualDiscount / 100, u = tier.usage, k = tier.cost || 0;
    const inScope = tier.list > 0 && (named === null || named.indexOf(nameKey(tier.name)) >= 0);
    // Four groups: monthly or annual, offered the increase or not.
    [[1 - a, false], [a, true]].forEach(([share, yearly]) => {
      const plan = yearly ? tier.list * (1 - d) : tier.list;
      [[inScope ? e : 0, true], [inScope ? 1 - e : 1, false]].forEach(([part, eligible]) => {
        const g = n * share * part;
        if (g <= 0) return;
        if (eligible) { r0sum += g * (plan + u); r1sum += g * (plan * (1 + i) + u); }
        if (!yearly) {
          for (let t = 1; t <= MONTHS; t++) {
            const base = g * Math.pow(s, t - 1);
            const moved = eligible && t >= R;
            const live = moved ? base * (1 - x) : base;
            const rate = moved ? plan * (1 + i) + u : plan + u;
            const row = m[t - 1];
            row.mrrBase += base * (plan + u); row.cashBase += base * (plan + u); row.costBase += base * k;
            row.mrr += live * rate; row.cash += live * rate; row.cost += live * k;
            if (moved) row.onNew += live;
          }
          if (eligible && R <= MONTHS) { const at = g * Math.pow(s, R - 1); offered += at; lost += at * x; lostRevenue += at * x * (plan + u); }
        } else {
          for (let j = 1; j <= MONTHS; j++) {          // the twelfth who renew in month j
            const c0 = g / MONTHS, kept = c0 * Math.pow(s, MONTHS), moved = eligible && j >= R;
            const after = moved ? kept * (1 - x) : kept, planAfter = moved ? plan * (1 + i) : plan;
            if (eligible && !moved) waiting += kept;
            if (moved) { offered += kept; lost += kept * x; lostRevenue += kept * x * (plan + u); }
            for (let t = 1; t <= MONTHS; t++) {
              const row = m[t - 1], renewed = t >= j;
              const nb = renewed ? kept : c0, nn = renewed ? after : c0, pn = renewed ? planAfter : plan;
              row.mrrBase += nb * (plan + u); row.mrr += nn * (pn + u);
              row.cashBase += nb * u + (t === j ? kept * plan * MONTHS : 0);
              row.cash += nn * u + (t === j ? after * planAfter * MONTHS : 0);
              row.costBase += nb * k; row.cost += nn * k;
              if (moved && renewed) row.onNew += after;
            }
          }
        }
      });
    });
  });
  return { m: m, offered: offered, lost: lost, lostRevenue: lostRevenue, waiting: waiting, r0: r0sum, r1: r1sum, R: R };
}
function priceIncrease(cfg, r) {
  const inc = cfg.increase, base = rollout(cfg, isNum(inc.extraChurn) ? inc.extraChurn : 0);
  const extra = isNum(inc.extraChurn) ? inc.extraChurn : 0;
  const costed = !!r.margin && r.margin.complete;
  // Each change is the difference of the two figures as shown, so the rows add up to the cent.
  const diff = (a, b) => round(round(a, 2) - round(b, 2), 2);
  const months = base.m.map((row) => ({
    month: row.month, onNewPrice: round(row.onNew, 2),
    mrrBase: round(row.mrrBase, 2), mrr: round(row.mrr, 2), mrrChange: diff(row.mrr, row.mrrBase),
    cashBase: round(row.cashBase, 2), cash: round(row.cash, 2), cashChange: diff(row.cash, row.cashBase),
    grossProfitChange: costed ? diff(row.mrr - row.cost, row.mrrBase - row.costBase) : null
  }));
  const last = base.m[MONTHS - 1];
  const sum = (key, rows) => rows.reduce((s, row) => s + row[key], 0);
  const breakEven = base.r1 > 0 ? (1 - base.r0 / base.r1) * 100 : null;
  const onLine = breakEven !== null && Math.abs(extra - breakEven) < 5e-5;   // your extra churn is the break-even, to four decimals
  // Half and one and a half times your extra churn, capped at 100%: none when you assume none.
  const cases = extra > 0 ? [0.5, 1, 1.5].map((f) => {
    const ex = Math.min(100, extra * f), run = f === 1 ? base : rollout(cfg, ex), l = run.m[MONTHS - 1];
    return { factor: f, extraChurn: round(ex, 2), mrr12Change: diff(l.mrr, l.mrrBase), cashChange: diff(sum("cash", run.m), sum("cashBase", run.m)) };
  }).filter((k, n, all) => n === 0 || k.extraChurn !== all[n - 1].extraChurn) : [];
  const out = {
    percent: inc.percent, tiers: Array.isArray(inc.tiers) && inc.tiers.length ? inc.tiers.map((n) => String(n).trim()) : null,
    eligible: isNum(inc.eligible) ? inc.eligible : 100, start: isNum(inc.start) ? inc.start : 1, grandfather: isNum(inc.grandfather) ? inc.grandfather : 0,
    repriceMonth: base.R, churn: isNum(inc.churn) ? inc.churn : 0, extraChurn: extra,
    mrrToday: r.summary.mrr, mrr12Base: round(last.mrrBase, 2), mrr12: round(last.mrr, 2), mrr12Change: diff(last.mrr, last.mrrBase),
    arr12Base: round(last.mrrBase * 12, 2), arr12: round(last.mrr * 12, 2), arr12Change: diff(last.mrr * 12, last.mrrBase * 12),
    cash12Base: round(sum("cashBase", base.m), 2), cash12: round(sum("cash", base.m), 2), cashChange: diff(sum("cash", base.m), sum("cashBase", base.m)),
    grossProfit12Change: costed ? months[MONTHS - 1].grossProfitChange : null,
    breakEvenExtraChurn: breakEven === null ? null : (extra > 0 && !onLine ? apart(breakEven, extra) : round(breakEven, 1)),
    offered: round(base.offered, 2), lost: round(base.lost, 2), arrLost: round(base.lostRevenue * 12, 2), stillOnOldPrice: round(base.waiting, 2),
    months: months, cases: cases, readout: []
  };
  const L = out.readout, scope = out.tiers ? listWords(out.tiers.map((n) => '"' + n + '"')) : "every paid tier";
  L.push("A " + fmtPlain(inc.percent) + "% increase on the plan price of " + scope + (out.eligible < 100 ? ", for " + fmtPlain(out.eligible) + "% of their customers" : "") +
    (base.R > MONTHS ? ", repriced from month " + base.R + ": after these 12 months, so nothing changes in them." : ", repriced from month " + base.R + (out.grandfather ? " (month " + out.start + " plus " + plural(out.grandfather, "month", "months") + " grandfathered)" : "") + "."));
  if (base.R <= MONTHS) {
    L.push("By month 12, MRR is " + usd(out.mrr12) + " against " + usd(out.mrr12Base) + " at today's prices (" + (out.mrr12Change >= 0 ? "up " : "down ") + usd(Math.abs(out.mrr12Change)) + "), so ARR is " + usd(out.arr12) + "." + (out.churn > 0 ? " Both include " + fmtPlain(out.churn) + "% monthly churn." : " Neither includes churn: give a monthly churn to count it."));
    L.push("Cash over the 12 months is " + (out.cashChange >= 0 ? "up " : "down ") + usd(Math.abs(out.cashChange)) + ". Annual payers pay the new price for a year at their renewal, so cash moves in steps, not smoothly.");
    if (costed) L.push("Gross profit in month 12 is " + (out.grossProfit12Change >= 0 ? "up " : "down ") + usd(Math.abs(out.grossProfit12Change)) + " a month, from your costs to serve.");
    else L.push("Give a cost to serve for every tier with customers to see the change in gross profit.");
    if (breakEven !== null) L.push("The break-even is about " + out.breakEvenExtraChurn + "%: the increase pays as long as fewer than that share of the customers offered it leave because of it." +
      (extra > 0 ? " You assumed " + fmtPlain(extra) + "%" + (onLine ? ", right on the break-even." : extra > breakEven ? ", over the break-even, so it loses revenue." : ", under it.") : ""));
    if (out.lost > 0) L.push("About " + plural(Math.round(out.lost), "customer leaves", "customers leave") + " because of it, " + usd(out.arrLost) + " of ARR at the old price.");
    if (out.stillOnOldPrice > 0.5) L.push("About " + plural(Math.round(out.stillOnOldPrice), "annual customer is", "annual customers are") + " still on the old price in month 12, waiting for a renewal after the repricing month.");
    if (extra > 0) L.push("The extra churn is your assumption, not a forecast. The cases at half and one and a half times it (capped at 100%) are AAJ's way to show how much the answer leans on it.");
    else L.push("This assumes no customer leaves because of the increase. Give an extra churn to test that: the break-even above is the most it can be.");
  }
  return out;
}
function listWords(a) { return a.length < 2 ? a.join("") : a.slice(0, -1).join(", ") + " and " + a[a.length - 1]; }

// ---- a spreadsheet with the formulas in it: CSV that Excel and Google Sheets open as a live model
// The inputs are numbers; every other figure is a formula over them, so a change follows through.
// Text that a spreadsheet would run as a formula (a tier named "=1+1") is written with a leading
// apostrophe, so only this engine's own formulas run. The price increase, when given, is added
// as the engine's figures, labelled as values: it is not rebuilt in formulas.
const SHEET_METHOD = "https://skills.aajconsult.com/skills/pricing-and-packaging";
function sheetCell(v) {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return String(v);
  let s = typeof v === "object" ? v.f : String(v);
  if (typeof v !== "object" && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
function spreadsheet(cfg) {
  const rows = [], add = (row) => { rows.push(row || []); return rows.length; };
  const F = (f) => ({ f: "=" + f }), opt = (v) => (isNum(v) ? v : "");
  const tiers = cfg.tiers || [], c = cfg.compare || {}, r = analyze(cfg);
  add(["AAJ pricing-and-packaging spreadsheet", SHEET_METHOD]);
  add(["Change the numbers in the input columns. Every other figure is a formula, so it follows."]);
  add();
  const D = add(["Annual discount %", isNum(cfg.annualDiscount) ? cfg.annualDiscount : 0]);
  const T = add(["Gross margin target %", opt(cfg.targetMargin)]);
  add();
  add(["Tier", "Price a month", "Customers", "Seats a customer", "Usage a customer", "Paying yearly %", "Annual discount %", "Cost to serve",
    "List price a customer", "Revenue a customer", "MRR", "Gross profit", "Gross margin %", "Floor for the target"]);
  const first = rows.length + 1;
  tiers.forEach((t) => {
    const k = rows.length + 1;
    add([String(t.name).trim(), t.price, t.customers, opt(t.seats), opt(t.usage), opt(t.annualShare), isNum(t.annualDiscount) ? t.annualDiscount : F("$B$" + D), opt(t.cost),
      F("B" + k + '*IF(D' + k + '="",1,D' + k + ")"),
      F("I" + k + "*(1-F" + k + "/100*G" + k + "/100)+E" + k),
      F("C" + k + "*J" + k),
      F('IF(H' + k + '="","",K' + k + "-C" + k + "*H" + k + ")"),
      F('IF(OR(H' + k + '="",J' + k + '<=0),"",(1-H' + k + "/J" + k + ")*100)"),
      F('IF(OR(H' + k + '="",$B$' + T + '="",J' + k + '<=0),"",H' + k + "/(1-$B$" + T + "/100))")]);
  });
  const last = rows.length, col = (x) => x + first + ":" + x + last;
  add();
  const MRR = add(["MRR", F("SUM(" + col("K") + ")")]);
  add(["ARR", F("B" + MRR + "*12")]);
  const CUS = add(["Customers", F("SUM(" + col("C") + ")")]);
  const PAY = add(["Paying customers", F("SUMIF(" + col("J") + ',">0",' + col("C") + ")")]);
  add(["Blended ARPU", F("IF(B" + CUS + "=0,0,B" + MRR + "/B" + CUS + ")")]);
  const PARPU = add(["ARPU across paying customers", F("IF(B" + PAY + "=0,0,B" + MRR + "/B" + PAY + ")")]);
  const GP = add(["Gross profit a month", F("IF(OR(COUNT(" + col("H") + ")=0,SUMPRODUCT((" + col("H") + '="")*(' + col("C") + '>0))>0),"",SUM(' + col("L") + "))")]);
  add(["Gross margin %", F('IF(OR(B' + GP + '="",B' + MRR + '<=0),"",B' + GP + "/B" + MRR + "*100)")]);

  // Pricing models for the same customers. Blank inputs leave a model's row blank.
  const cmp = cfg.compare ? r.compare : null;
  add();
  add(["Pricing models for the same customers"]);
  const CC = add(["Customers", cmp ? cmp.customers : F("B" + PAY)]);
  const CK = add(["Cost to serve a customer", cmp ? (cmp.cost === null ? "" : cmp.cost) : ""]);
  const CS = add(["Paying yearly %", cmp ? cmp.annualShare : 0]);
  const CD = add(["Annual discount %", cmp ? cmp.annualDiscount : F("B" + D)]);
  add(["Model", "Price", "Seats a customer", "Price a unit", "Units a customer", "Platform fee", "List price a customer", "Revenue a customer", "MRR", "ARR", "Gross profit", "Gross margin %", "Clears the target", "Against today %"]);
  const tierRows = c.tiered ? c.tiered.tiers : [];
  const tStart = rows.length + 8, tEnd = tStart + Math.max(3, tierRows.length) - 1;   // the tiered model's own table, below
  const outCols = (k, usage) => [
    F('IF(G' + k + '="","",G' + k + "*(1-$B$" + CS + "/100*$B$" + CD + "/100)" + (usage ? "+D" + k + "*E" + k : "") + ")"),
    F('IF(H' + k + '="","",H' + k + "*$B$" + CC + ")"),
    F('IF(I' + k + '="","",I' + k + "*12)"),
    F('IF(OR(I' + k + '="",$B$' + CK + '=""),"",I' + k + "-$B$" + CK + "*$B$" + CC + ")"),
    F('IF(OR(H' + k + '="",$B$' + CK + '=""),"",IF(H' + k + '<=0,"",(1-$B$' + CK + "/H" + k + ")*100))"),
    F('IF(OR(H' + k + '="",$B$' + CK + '="",$B$' + T + '=""),"",IF(H' + k + ">=$B$" + CK + "/(1-$B$" + T + '/100)-0.000001,"Yes","No"))'),
    F('IF(OR(H' + k + '="",$B$' + PARPU + '=0),"",(H' + k + "/$B$" + PARPU + "-1)*100)")];
  let k = rows.length + 1;
  add(["Today", "", "", "", "", "", "", F("B" + PARPU)].concat(outCols(k).slice(1, 6)));
  k = rows.length + 1;
  add(["Flat price", opt(c.flat && c.flat.price), "", "", "", "", F('IF(B' + k + '="","",B' + k + ")")].concat(outCols(k)));
  k = rows.length + 1;
  add(["Per seat", opt(c.perSeat && c.perSeat.price), opt(c.perSeat && c.perSeat.seats), "", "", "", F('IF(OR(B' + k + '="",C' + k + '=""),"",B' + k + "*C" + k + ")")].concat(outCols(k)));
  k = rows.length + 1;
  add(["Usage", "", "", opt(c.usage && c.usage.unitPrice), opt(c.usage && c.usage.units), opt(c.usage && c.usage.platformFee), F('IF(AND(D' + k + '="",F' + k + '=""),"",F' + k + "+0)")].concat(outCols(k, true)));
  k = rows.length + 1;
  add(["Tiered", "", "", "", "", "", F("IF(SUM(C" + tStart + ":C" + tEnd + ')=0,"",SUMPRODUCT(B' + tStart + ":B" + tEnd + ",C" + tStart + ":C" + tEnd + ")/SUM(C" + tStart + ":C" + tEnd + "))")].concat(outCols(k)));
  add();
  add(["Tiered model: tier", "Price a month", "Share of customers %"]);
  if (rows.length + 1 !== tStart) throw new Error("spreadsheet layout");
  for (let i = 0; i < Math.max(3, tierRows.length); i++) { const t = tierRows[i]; add(t ? [String(t.name).trim(), t.price, t.share] : ["", "", ""]); }

  if (r.increase) {
    const inc = r.increase;
    add();
    add(["Price increase over 12 months: the AAJ engine's figures, as values, not formulas"]);
    add(["Increase %", inc.percent, "Repriced from month", inc.repriceMonth, "Monthly churn %", inc.churn, "Extra churn when offered %", inc.extraChurn]);
    add(["Month", "On the new price", "MRR at today's prices", "MRR with the increase", "MRR change", "Cash at today's prices", "Cash with the increase", "Cash change", "Gross profit change"]);
    inc.months.forEach((m) => add([m.month, m.onNewPrice, m.mrrBase, m.mrr, m.mrrChange, m.cashBase, m.cash, m.cashChange, m.grossProfitChange]));
  }
  return rows.map((row) => row.map(sheetCell).join(",")).join("\r\n") + "\r\n";
}

// The older entry point: a list of tiers, and optionally the rest of the input.
function analyzePricing(tiersInput, rest) { return analyze(Object.assign({}, rest || {}, { tiers: tiersInput || [] })); }

// Every problem with the input, in words. An empty list means the input can be modelled.
function validate(cfg) {
  const errs = [];
  const q = (s) => '"' + clean(s) + '"';
  const nameFault = (n) => (/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(n) || n.trim().length > NAME_MAX ? '"name" must be one line of up to ' + NAME_MAX + " characters." : "");
  const list = (a) => a.map(q).join(", ");
  if (!cfg || typeof cfg !== "object" || Array.isArray(cfg)) return ['Give {"tiers": [{ "name": "Starter", "price": 29, "customers": 600 }, ...]}.'];
  const unknown = Object.keys(cfg).filter((k) => TOP_FIELDS.indexOf(k) < 0);
  if (unknown.length) errs.push("Unrecognised field" + (unknown.length > 1 ? "s" : "") + ": " + list(unknown) + ". Expected: " + TOP_FIELDS.join(", ") + ".");
  const percent = (v, where, max, upTo) => {
    if (!isNum(v) || v < 0 || (upTo ? v > max : v >= max)) errs.push(where + " must be a percentage from 0 to " + (upTo ? "" : "under ") + max + ".");
    else if (v > 0 && v < 1) errs.push(where + " is " + v + ". Give a percentage: 20 for 20%, not 0.2.");
  };
  // A dollar amount: 0, or one cent or more. Anything smaller would print as $0 and mislead.
  const dollars = (v, where) => {
    if (!isNum(v) || v < 0) errs.push(where + " must be a number, 0 or more.");
    else if (v > 0 && v < 0.01) errs.push(where + " is " + v + ", under one cent. Give dollars: 29 for $29, 0.5 for 50 cents.");
  };
  if (cfg.annualDiscount !== undefined) percent(cfg.annualDiscount, '"annualDiscount"', 100, false);
  if (cfg.targetMargin !== undefined) percent(cfg.targetMargin, '"targetMargin"', 100, false);
  if (!Array.isArray(cfg.tiers) || !cfg.tiers.length) {
    errs.push('"tiers" must be a list with at least one tier: [{ "name": "Starter", "price": 29, "customers": 600 }, ...].');
    return errs;
  }
  if (cfg.tiers.length > MAX_TIERS) errs.push('"tiers" has ' + cfg.tiers.length + " tiers. This engine reads up to " + MAX_TIERS + ".");
  const seen = {}, known = {};
  cfg.tiers.forEach((t, i) => {
    const label = t && typeof t.name === "string" && t.name.trim() ? q(t.name.trim()) : "tier " + (i + 1);
    if (!t || typeof t !== "object" || Array.isArray(t)) { errs.push(label + ' must be {"name", "price", "customers"}.'); return; }
    const bad = Object.keys(t).filter((k) => TIER_FIELDS.indexOf(k) < 0);
    if (bad.length) errs.push(label + ": unrecognised field " + list(bad) + ". Expected: " + TIER_FIELDS.join(", ") + ".");
    if (typeof t.name !== "string" || !t.name.trim()) errs.push(label + ': "name" is required.');
    else if (nameFault(t.name)) errs.push(label + ": " + nameFault(t.name));
    else if (seen.hasOwnProperty("$" + nameKey(t.name))) errs.push("Two tiers are named " + q(t.name.trim()) + ". Give each tier its own name.");
    else { seen["$" + nameKey(t.name)] = true; known["$" + nameKey(t.name)] = t; }
    dollars(t.price, label + ': "price"');
    if (!isNum(t.customers) || t.customers < 0) errs.push(label + ': "customers" must be a number, 0 or more.');
    else if (Math.floor(t.customers) !== t.customers) errs.push(label + ': "customers" must be a whole number.');
    ["usage", "cost"].forEach((k) => { if (t[k] !== undefined) dollars(t[k], label + ': "' + k + '"'); });
    if (t.seats !== undefined && (!isNum(t.seats) || t.seats < 1)) errs.push(label + ': "seats" must be a number, 1 or more: the average seats a customer on this tier pays for.');
    if (t.annualShare !== undefined) percent(t.annualShare, label + ': "annualShare"', 100, true);
    if (t.annualDiscount !== undefined) percent(t.annualDiscount, label + ': "annualDiscount"', 100, false);
  });

  const sc = cfg.scenario;
  if (sc !== undefined) {
    if (!sc || typeof sc !== "object" || Array.isArray(sc)) { errs.push('"scenario" must be {"tiers": [...], "moves": [...]}.'); return errs; }
    const extra = Object.keys(sc).filter((k) => k !== "tiers" && k !== "moves");
    if (extra.length) errs.push("scenario: unrecognised field " + list(extra) + ". Expected: tiers, moves.");
    const sT = sc.tiers === undefined ? [] : sc.tiers, sM = sc.moves === undefined ? [] : sc.moves;
    if (!Array.isArray(sT)) errs.push('scenario: "tiers" must be a list such as [{ "name": "Growth", "price": 119, "customerChange": -20 }].');
    if (!Array.isArray(sM)) errs.push('scenario: "moves" must be a list such as [{ "from": "Starter", "to": "Growth", "customers": 30 }].');
    if (Array.isArray(sT) && Array.isArray(sM) && !sT.length && !sM.length) errs.push('scenario: give at least one change in "tiers" or "moves".');
    const has = (n) => typeof n === "string" && known.hasOwnProperty("$" + nameKey(n));
    const pool = {}, taken = {}, listed = {};
    Object.keys(known).forEach((k) => { pool[k] = isNum(known[k].customers) ? known[k].customers : 0; taken[k] = 0; });
    let sound = errs.length === 0;
    (Array.isArray(sT) ? sT : []).forEach((s, i) => {
      const at = "scenario tier " + (i + 1);
      if (!s || typeof s !== "object" || Array.isArray(s)) { errs.push(at + ' must be {"name", "price", "customerChange"}.'); sound = false; return; }
      const bad = Object.keys(s).filter((k) => ["name", "price", "customerChange"].indexOf(k) < 0);
      if (bad.length) { errs.push(at + ": unrecognised field " + list(bad) + ". Expected: name, price, customerChange."); sound = false; }
      if (typeof s.name !== "string" || !s.name.trim()) { errs.push(at + ': "name" is required: the tier to change.'); sound = false; return; }
      if (!has(s.name)) { errs.push("scenario: no tier is named " + q(s.name.trim()) + "."); sound = false; return; }
      const k = "$" + nameKey(s.name), label = q(String(s.name).trim());
      if (listed[k]) { errs.push("scenario: " + label + " is listed twice."); sound = false; return; }
      listed[k] = true;
      if (s.price === undefined && s.customerChange === undefined) { errs.push("scenario: " + label + ' needs a "price" or a "customerChange".'); sound = false; }
      if (s.price !== undefined) { const before = errs.length; dollars(s.price, "scenario: " + label + ': "price"'); if (errs.length > before) sound = false; }
      if (s.customerChange !== undefined) {
        if (!isNum(s.customerChange) || Math.floor(s.customerChange) !== s.customerChange) { errs.push("scenario: " + label + ': "customerChange" must be a whole number: minus for customers who leave, plus for customers who join.'); sound = false; }
        else pool[k] += s.customerChange;
      }
    });
    (Array.isArray(sM) ? sM : []).forEach((m, i) => {
      const at = "scenario move " + (i + 1);
      if (!m || typeof m !== "object" || Array.isArray(m)) { errs.push(at + ' must be {"from", "to", "customers"}.'); sound = false; return; }
      const bad = Object.keys(m).filter((k) => ["from", "to", "customers"].indexOf(k) < 0);
      if (bad.length) { errs.push(at + ": unrecognised field " + list(bad) + ". Expected: from, to, customers."); sound = false; }
      let ok = true;
      ["from", "to"].forEach((k) => {
        if (typeof m[k] !== "string" || !m[k].trim()) { errs.push(at + ': "' + k + '" is required: the name of a tier.'); ok = false; }
        else if (!has(m[k])) { errs.push("scenario: no tier is named " + q(m[k].trim()) + "."); ok = false; }
      });
      if (ok && nameKey(m.from) === nameKey(m.to)) { errs.push("scenario: a move needs two different tiers, and this one goes from " + q(String(m.from).trim()) + " to itself."); ok = false; }
      if (!isNum(m.customers) || m.customers <= 0 || Math.floor(m.customers) !== m.customers) { errs.push(at + ': "customers" must be a whole number above 0.'); ok = false; }
      if (!ok) { sound = false; return; }
      taken["$" + nameKey(m.from)] += m.customers;
    });
    // Only when everything else is sound: does any tier end up with fewer than no customers?
    if (sound) {
      Object.keys(known).forEach((k) => {
        const name = q(String(known[k].name).trim()), start = known[k].customers;
        if (pool[k] < 0) errs.push("scenario: " + name + " has " + plural(start, "customer", "customers") + ", and the scenario takes away " + fmtInt(start - pool[k]) + ".");
        else if (taken[k] > pool[k]) errs.push("scenario: " + name + " has " + plural(pool[k], "customer", "customers") + (pool[k] !== start ? " after its own change" : "") + ", and the scenario moves out " + fmtInt(taken[k]) + ".");
      });
    }
  }
  const obj = (v) => v && typeof v === "object" && !Array.isArray(v);
  const whole = (v, where, lo, hi, what) => {
    if (!isNum(v) || Math.floor(v) !== v || v < lo || v > hi) errs.push(where + " must be a whole number from " + lo + " to " + hi + (what ? ": " + what : "") + ".");
  };
  const fields = (o, where, allowed) => {
    const bad = Object.keys(o).filter((k) => allowed.indexOf(k) < 0);
    if (bad.length) errs.push(where + ": unrecognised field " + list(bad) + ". Expected: " + allowed.join(", ") + ".");
  };
  const cmp = cfg.compare;
  if (cmp !== undefined) {
    if (!obj(cmp)) errs.push('"compare" must be {"flat": {...}, "perSeat": {...}, "usage": {...}, "tiered": {...}}, with at least one model.');
    else {
      fields(cmp, "compare", COMPARE_FIELDS);
      if (!MODEL_ORDER.some((k) => cmp[k] !== undefined)) errs.push('compare: give at least one model: "flat", "perSeat", "usage" or "tiered".');
      if (cmp.customers !== undefined && (!isNum(cmp.customers) || cmp.customers < 0 || Math.floor(cmp.customers) !== cmp.customers)) errs.push('compare: "customers" must be a whole number, 0 or more.');
      if (cmp.cost !== undefined) dollars(cmp.cost, 'compare: "cost"');
      if (cmp.annualShare !== undefined) percent(cmp.annualShare, 'compare: "annualShare"', 100, true);
      if (cmp.annualDiscount !== undefined) percent(cmp.annualDiscount, 'compare: "annualDiscount"', 100, false);
      const shapes = { flat: '{"price": 79}', perSeat: '{"price": 15, "seats": 5}', usage: '{"unitPrice": 0.02, "units": 3000, "platformFee": 20}', tiered: '{"tiers": [{"name": "Basic", "price": 39, "share": 60}, ...]}' };
      MODEL_ORDER.forEach((k) => {
        const m = cmp[k], at = "compare: " + q(k);
        if (m === undefined) return;
        if (!obj(m)) { errs.push(at + " must be " + shapes[k] + "."); return; }
        fields(m, at, MODEL_FIELDS[k]);
        if (k === "flat" || k === "perSeat") {
          if (m.price === undefined) errs.push(at + ': "price" is required.'); else dollars(m.price, at + ': "price"');
        }
        if (k === "perSeat" && (!isNum(m.seats) || m.seats < 1)) errs.push(at + ': "seats" must be a number, 1 or more: the average seats a customer pays for.');
        if (k === "usage") {
          if (!isNum(m.unitPrice) || m.unitPrice <= 0) errs.push(at + ': "unitPrice" must be a number above 0: the price of one unit, in dollars.');
          if (!isNum(m.units) || m.units < 0) errs.push(at + ': "units" must be a number, 0 or more: the units one customer uses in a month.');
          if (m.platformFee !== undefined) dollars(m.platformFee, at + ': "platformFee"');
        }
        if (k === "tiered") {
          if (!Array.isArray(m.tiers) || !m.tiers.length) { errs.push(at + ': "tiers" must be a list such as [{"name": "Basic", "price": 39, "share": 60}].'); return; }
          if (m.tiers.length > MAX_TIERS) errs.push(at + ' has ' + m.tiers.length + " tiers. This engine reads up to " + MAX_TIERS + ".");
          const names = {};
          let total = 0, sound = true;
          m.tiers.forEach((t, i) => {
            const lab = at + " tier " + (i + 1);
            if (!obj(t)) { errs.push(lab + ' must be {"name", "price", "share"}.'); sound = false; return; }
            fields(t, lab, ["name", "price", "share"]);
            if (typeof t.name !== "string" || !t.name.trim()) errs.push(lab + ': "name" is required.');
            else if (nameFault(t.name)) errs.push(lab + ": " + nameFault(t.name));
            else if (names["$" + nameKey(t.name)]) errs.push(at + ": two tiers are named " + q(t.name.trim()) + ".");
            else names["$" + nameKey(t.name)] = true;
            dollars(t.price, lab + ': "price"');
            if (!isNum(t.share) || t.share < 0) { errs.push(lab + ': "share" must be a number, 0 or more: its share of customers.'); sound = false; }
            else total += t.share;
          });
          if (sound && !(total > 0)) errs.push(at + ': the shares add up to 0. Give each tier its share of customers, such as 60, 30 and 10.');
        }
      });
    }
  }
  const inc = cfg.increase;
  if (inc !== undefined) {
    if (!obj(inc)) errs.push('"increase" must be {"percent": 10, ...}: the increase to roll through renewals.');
    else {
      fields(inc, "increase", INCREASE_FIELDS);
      if (!isNum(inc.percent) || inc.percent <= 0 || inc.percent > 100) errs.push('increase: "percent" must be a number above 0 and up to 100: the increase in the plan price.');
      else if (inc.percent < 1) errs.push('increase: "percent" is ' + inc.percent + ". Give a percentage: 10 for 10%, not 0.1.");
      if (inc.eligible !== undefined) {
        if (!isNum(inc.eligible) || inc.eligible <= 0 || inc.eligible > 100) errs.push('increase: "eligible" must be a percentage above 0 and up to 100: the share of customers who get the new price.');
        else if (inc.eligible < 1) errs.push('increase: "eligible" is ' + inc.eligible + ". Give a percentage: 80 for 80%, not 0.8.");
      }
      if (inc.start !== undefined) whole(inc.start, 'increase: "start"', 1, MONTHS, "the month the rollout starts");
      if (inc.grandfather !== undefined) whole(inc.grandfather, 'increase: "grandfather"', 0, MONTHS, "the months after the start before a customer is repriced");
      if (inc.churn !== undefined && (!isNum(inc.churn) || inc.churn < 0 || inc.churn >= 100)) errs.push('increase: "churn" must be a percentage from 0 to under 100: the share of customers lost each month at any price.');
      if (inc.extraChurn !== undefined && (!isNum(inc.extraChurn) || inc.extraChurn < 0 || inc.extraChurn > 100)) errs.push('increase: "extraChurn" must be a percentage from 0 to 100: the share of customers offered the new price who leave because of it.');
      if (inc.tiers !== undefined) {
        if (!Array.isArray(inc.tiers) || !inc.tiers.length) errs.push('increase: "tiers" must be a list of tier names, such as ["Growth", "Scale"]. Leave it out to raise every paid tier.');
        else {
          const seenInc = {};
          inc.tiers.forEach((n) => {
            if (typeof n !== "string" || !n.trim()) { errs.push('increase: "tiers" must list tier names.'); return; }
            const key = "$" + nameKey(n);
            if (!known.hasOwnProperty(key)) errs.push("increase: no tier is named " + q(n.trim()) + ".");
            else if (seenInc[key]) errs.push("increase: " + q(n.trim()) + " is listed twice.");
            else if (!(readTier(known[key], cfg).list > 0)) errs.push("increase: " + q(n.trim()) + " has no price to raise.");
            seenInc[key] = true;
          });
        }
      } else if (!cfg.tiers.some((t) => obj(t) && readTier(t, cfg).list > 0)) errs.push("increase: no tier has a price to raise.");
    }
  }
  // Last, with everything else in order: figures too large to show to the cent are refused, not printed.
  // A number in the input that is already past the limit is refused before the model runs.
  if (!errs.length && (outOfRange(cfg) || outOfRange(analyze(cfg)))) {
    errs.push("These numbers come to a figure of " + fmtInt(MAX_FIGURE) + " or more, which this engine does not show exactly. Check the prices, customer counts and percentages.");
  }
  return errs;
}
// True when any number in a result is not finite, or is at or past MAX_FIGURE.
function outOfRange(v) {
  if (typeof v === "number") return !isFinite(v) || Math.abs(v) >= MAX_FIGURE;
  if (v && typeof v === "object") return Object.keys(v).some((k) => outOfRange(v[k]));
  return false;
}
// The name the web tool has always called.
function validateTiers(cfg) { return validate(cfg); }

// ---- the result as plain text: what the command line prints and what the web tool copies
function pad(s, n) { s = "" + s; return s.length >= n ? s : s + " ".repeat(n - s.length); }
function padl(s, n) { s = "" + s; return s.length >= n ? s : " ".repeat(n - s.length) + s; }
// A plain-text table: a header row, a rule, then the rows. Columns are as wide as their widest cell.
function table(head, rows, right, indent) {
  const all = [head].concat(rows);
  const w = head.map((_, i) => all.reduce((m, r) => Math.max(m, String(r[i]).length), 0));
  const line = (r) => (indent || "") + r.map((c, i) => (right[i] ? padl(c, w[i]) : pad(c, w[i]))).join("  ").replace(/\s+$/, "");
  return [line(head), line(w.map((n) => "-".repeat(n)))].concat(rows.map(line));
}

// How one tier of a result is charged, in words. Empty for a flat price with nothing added.
function chargedHow(t, target) {
  const parts = [];
  if (t.unit === "seat") parts.push(fmtPlain(t.seats) + (t.seats === 1 ? " seat" : " seats") + " a customer, " + usd(t.listPerCustomer) + " at list");
  if (t.annualShare > 0) parts.push(fmtPlain(t.annualShare) + "% pay yearly" + (t.annualDiscount > 0 ? " at " + fmtPlain(t.annualDiscount) + "% off" : " at no discount"));
  if (t.usage > 0) parts.push("usage " + usd(t.usage) + " a customer");
  if (t.cost !== null) {
    const notes = [];
    if (t.marginPct !== null) notes.push("margin " + t.marginPct + "%");
    if (t.floor !== null && target !== null) notes.push("the " + fmtPlain(target) + "% target needs " + usd(t.floor) + " a customer");
    parts.push("costs " + usd(t.cost) + " a customer to serve" + (notes.length ? " (" + notes.join("; ") + ")" : ""));
  }
  return parts.join("; ");
}

function render(r, source) {
  const L = [];
  const s = r.summary;
  L.push("Pricing and ARPU model");
  L.push("Source: " + source);
  L.push("");
  table(["Tier", "Price", "Customers", "Per customer", "MRR", "Rev %", "Cust %", "Step"],
    r.tiers.map((t) => [t.name, usd(t.price) + (t.unit === "seat" ? "/seat" : ""), fmtInt(t.customers), usd(t.revenuePerCustomer), usd(t.revenue),
      t.revenueShare + "%", t.customerShare + "%", t.stepMultiple ? times(t.stepMultiple) : "-"]),
    [false, true, true, true, true, true, true, true]).forEach((l) => L.push(l));
  const details = r.tiers.map((t) => { const how = chargedHow(t, r.margin ? r.margin.target : null); return how ? "  " + t.name + ": " + how : null; }).filter(Boolean);
  if (details.length) { L.push(""); L.push("How each tier is charged"); details.forEach((d) => L.push(d)); }
  L.push("");
  L.push("MRR:            " + usd(s.mrr));
  L.push("ARR:            " + usd(s.arr));
  const beside = [];
  if (s.freeCustomers > 0) beside.push(usd(s.paidARPU) + " across paying customers");
  if (s.arpuVsEntry && r.tiers.filter((t) => t.multipleVsEntry !== null).length > 1) beside.push(times(s.arpuVsEntry) + " the entry tier");
  L.push("Blended ARPU:   " + usd(s.blendedARPU) + (beside.length ? "   (" + beside.join(", ") + ")" : ""));
  if (r.ladder.steps.length) {
    L.push("Price ladder:   " + r.tiers.map((t) => usd(r.ladder.basis === "customer" ? t.listPerCustomer : t.price)).join(" -> ") +
      (r.ladder.basis === "seat" ? "   (per seat)" : r.ladder.basis === "customer" ? "   (what one customer pays at list)" : ""));
  }
  if (r.ladder.anchorMultiple !== null) {
    L.push("Anchor check:   " + (r.ladder.anchorMultiple < ANCHOR_MIN
      ? "Weak: the top tier is only " + times(r.ladder.anchorMultiple) + " the tier below"
      : "OK: the top tier is " + times(r.ladder.anchorMultiple) + " the tier below"));
  }
  if (r.margin && r.margin.complete && r.margin.marginPct !== null) L.push("Gross margin:   " + r.margin.marginPct + "%   (" + usd(r.margin.grossProfit) + " a month)");
  L.push("");
  L.push("Read-out:");
  if (!r.insights.length) L.push("  - No customers on any tier yet, so there is no mix to read.");
  r.insights.forEach((i) => L.push("  - " + i));
  if (r.scenario) {
    const sc = r.scenario, b = sc.before, a = sc.after;
    const delta = (n, f) => (n > 0 ? "+" : n < 0 ? "-" : "") + f(Math.abs(n));
    L.push("");
    L.push("What if");
    table(["", "Today", "Scenario", "Change"], [
      ["MRR", usd(b.mrr), usd(a.mrr), delta(sc.change.mrr, usd) + (sc.change.mrrPct !== null ? " (" + pctChange(sc.change.mrrPct, sc.change.mrr !== 0) + "%)" : "")],
      ["ARR", usd(b.arr), usd(a.arr), delta(a.arr - b.arr, usd)],
      ["Blended ARPU", usd(b.arpu), usd(a.arpu), delta(sc.change.arpu, usd)],
      ["Customers", fmtInt(b.customers), fmtInt(a.customers), delta(sc.change.customers, fmtInt)]
    ], [false, true, true, false]).forEach((l) => L.push(l));
    const moved = sc.tiers.filter((t) => t.priceBefore !== t.priceAfter || t.customersBefore !== t.customersAfter);
    if (moved.length) {
      const span = (x, y, f) => (x === y ? f(x) : f(x) + " to " + f(y));
      L.push("");
      table(["Tier", "Price", "Customers", "MRR"],
        moved.map((t) => [t.name, span(t.priceBefore, t.priceAfter, usd) + (t.unit === "seat" ? " a seat" : ""), span(t.customersBefore, t.customersAfter, fmtInt), span(t.mrrBefore, t.mrrAfter, usd)]),
        [false, false, false, false]).forEach((l) => L.push(l));
    }
    L.push("");
    sc.readout.forEach((i) => L.push("  - " + i));
  }
  const sign = (n) => (n > 0 ? "+" : n < 0 ? "-" : "") + usd(Math.abs(n));
  if (r.compare) {
    const c = r.compare, costed = c.cost !== null, rowsOut = (c.today ? [c.today] : []).concat(c.models);
    L.push("");
    L.push("Pricing models for the same " + plural(c.customers, "customer", "customers"));
    const head = ["Model", "Per customer", "MRR", "ARR"].concat(costed ? ["Gross profit", "Margin"] : []).concat(c.floor !== null ? ["Target"] : []).concat(c.today ? ["Against today"] : []);
    table(head, rowsOut.map((m) => [m.label, usd(m.revenuePerCustomer), usd(m.mrr), usd(m.arr)]
      .concat(costed ? [usd(m.grossProfit), m.marginPct === null ? "-" : m.marginPct + "%"] : [])
      .concat(c.floor !== null ? [m.clearsFloor ? "clears" : "under"] : [])
      .concat(c.today ? [m.vsToday === null ? "-" : pctChange(m.vsToday, m.mrr !== c.today.mrr) + "%"] : [])),
      head.map((h, i) => i > 0)).forEach((l) => L.push(l));
    L.push("");
    L.push("How each model charges");
    c.models.forEach((m) => L.push("  " + m.label + ": " + m.detail));
    L.push("");
    c.readout.forEach((i) => L.push("  - " + i));
  }
  if (r.increase) {
    const x = r.increase, gp = x.grossProfit12Change !== null;
    L.push("");
    L.push("Price increase over 12 months");
    if (x.repriceMonth <= MONTHS) {
      table(["", "Today's prices", "With the increase", "Change"], [
        ["MRR in month 12", usd(x.mrr12Base), usd(x.mrr12), sign(x.mrr12Change)],
        ["ARR in month 12", usd(x.arr12Base), usd(x.arr12), sign(x.arr12Change)],
        ["Cash over 12 months", usd(x.cash12Base), usd(x.cash12), sign(x.cashChange)]
      ].concat(gp ? [["Gross profit in month 12", "", "", sign(x.grossProfit12Change)]] : []), [false, true, true, true]).forEach((l) => L.push(l));
      if (x.cases.length) {
        L.push("");
        table(["Extra churn", "MRR change in month 12", "Cash change over 12 months"],
          x.cases.map((k) => [fmtPlain(k.extraChurn) + "%" + (k.factor === 1 ? " (yours)" : ""), sign(k.mrr12Change), sign(k.cashChange)]), [false, true, true]).forEach((l) => L.push(l));
      }
      L.push("");
      table(["Month", "On new price", "MRR change", "Cash change"].concat(gp ? ["Gross profit change"] : []),
        x.months.map((m) => [String(m.month), fmtInt(m.onNewPrice), sign(m.mrrChange), sign(m.cashChange)].concat(gp ? [sign(m.grossProfitChange)] : [])),
        [true, true, true, true, true]).forEach((l) => L.push(l));
      L.push("");
    }
    x.readout.forEach((i) => L.push("  - " + i));
  }
  L.push("");
  L.push("Note: customer counts drive the mix. For a product with no customers yet, enter an");
  L.push("estimated mix (counts per 100) and treat every figure here as an assumption.");
  return L.join("\n");
}

// Example Co. is fictional. Its tiers, mix and scenario are invented to show the model at work.
const DEMO = {
  tiers: [
    { name: "Starter",    price: 29,  customers: 600, annualShare: 20,  cost: 4 },
    { name: "Growth",     price: 99,  customers: 300, annualShare: 40,  cost: 9 },
    { name: "Scale",      price: 299, customers: 80,  annualShare: 50,  cost: 22 },
    { name: "Enterprise", price: 999, customers: 20,  annualShare: 100, cost: 60 }
  ],
  annualDiscount: 17,
  targetMargin: 80,
  scenario: {
    tiers: [{ name: "Growth", price: 119, customerChange: -20 }],
    moves: [{ from: "Starter", to: "Growth", customers: 30 }]
  },
  compare: {
    flat: { price: 79 },
    perSeat: { price: 15, seats: 5 },
    usage: { unitPrice: 0.02, units: 3000, platformFee: 20 },
    tiered: { tiers: [{ name: "Basic", price: 39, share: 60 }, { name: "Pro", price: 119, share: 30 }, { name: "Team", price: 349, share: 10 }] }
  },
  increase: { percent: 10, start: 2, grandfather: 1, churn: 2, extraChurn: 5 }
};
/* aaj:core:end */

/* ----------------------------- CLI ----------------------------- */

function main() {
  const argv = process.argv.slice(2);
  const jsonOut = argv.indexOf("--json") >= 0, csvOut = argv.indexOf("--csv") >= 0;
  const rest = argv.filter((a) => a !== "--json" && a !== "--csv");
  if (rest.indexOf("--help") >= 0 || rest.indexOf("-h") >= 0) {
    console.log(require("fs").readFileSync(__filename, "utf8").split("*/")[0].replace(/^#!.*\n/, "").replace(/^\/\*\*?/, ""));
    process.exit(0);
  }
  const isJson = (a) => a.trim().charAt(0) === "{" || a.trim().charAt(0) === "[";
  // A mistyped argument stops the run. It never falls back to the worked example.
  const stray = rest.filter((a) => a !== "--demo" && !/^--input=/.test(a) && !isJson(a));
  if (stray.length) {
    console.error((stray[0].trim() ? "Unrecognised argument: " + clean(stray[0]) : "The argument is empty.") + "\nGive your input as one JSON argument or with --input=file.json. Run --help for the input, or --demo for a worked example.");
    process.exit(1);
  }
  const files = rest.filter((a) => /^--input=/.test(a)), inlines = rest.filter(isJson), demo = rest.indexOf("--demo") >= 0;
  // One input a run. A second one used to be dropped without a word.
  if (files.length + inlines.length + (demo ? 1 : 0) > 1) {
    console.error("Give one input: --demo, --input=file.json, or one JSON argument.\nA shell splits JSON at its spaces unless the whole of it sits inside single quotes.");
    process.exit(1);
  }
  let cfg = DEMO;
  let source = "built-in demo data (Example Co., a fictional company)";
  if (files.length) {
    const path = files[0].slice("--input=".length);
    let text;
    try { text = require("fs").readFileSync(path, "utf8"); }
    catch (e) { console.error("Could not read the file " + clean(path) + "."); process.exit(1); }
    try { cfg = JSON.parse(text); }
    catch (e) { console.error(clean(path) + " is not valid JSON. Run --help for the input."); process.exit(1); }
    source = clean(path);
  }
  // A JSON argument works too (agents and the MCP server pass input this way).
  if (inlines.length) {
    try { cfg = JSON.parse(inlines[0]); }
    catch (e) { console.error("Invalid JSON. Run --help for the input, or --demo for a worked example."); process.exit(1); }
    source = "your input";
  }
  const problems = validate(cfg);
  if (problems.length) {
    console.error(problems.join("\n"));
    console.error("\nRun --help for the input, or --demo for a worked example.");
    process.exit(1);
  }
  const result = analyze(cfg);
  if (jsonOut && csvOut) { console.error("Give --json or --csv, not both."); process.exit(1); }
  if (csvOut) process.stdout.write(spreadsheet(cfg));
  else console.log(jsonOut ? JSON.stringify(result, null, 2) : render(result, source));
}

if (require.main === module) main();

module.exports = { DEMO, analyze, analyzePricing, validate, validateTiers, readTier, scenarioTiers, render, chargedHow, usd, fmtInt, fmtNum, fmtPlain, times, round, beside, apart, stepOf, pctChange, marginOf, usdUnder, pctText, clean, canLose, mustGain, NAME_MAX, SEARCH_STEPS,
  compareModels, priceIncrease, spreadsheet, sheetCell,
  ANCHOR_MIN, ARPU_LIFT, FEW_TIERS, MANY_TIERS, MAX_TIERS, MAX_FIGURE, TIER_FIELDS, TOP_FIELDS, COMPARE_FIELDS, INCREASE_FIELDS, MODEL_ORDER, MONTHS };
