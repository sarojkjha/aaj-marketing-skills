---
name: paid-media-budget-allocation
description: >-
  Use when the user wants to plan, split, or optimize a paid advertising budget
  across channels (Google, Microsoft, LinkedIn, Meta, TikTok, YouTube, Amazon,
  Capterra/G2, and more) to hit a CAC target or a customer goal. Also use when
  the user mentions ad budget allocation, channel mix, media plan, paid spend
  split, CAC target, marginal CAC, diminishing returns, or "how should I split
  my ad spend." Produces a defensible per-channel allocation with projected
  customers, blended CAC, LTV:CAC, payback, and pacing.
license: MIT
metadata:
  search_description: "Split a paid ad budget across Google, LinkedIn, Meta and more to hit a CAC target or customer goal, with projected customers, blended CAC and payback."
  publisher: AAJ
  slug: paid-media-budget-allocation
  category: Paid Media & Budgeting
  phase: Design
  difficulty: Intermediate
  card: >-
    Splits spend across channels to hit a CAC target, with diminishing returns
    modelled.
  version: 1.7.2
  sprint: unit-economics-retention
  topic: paid-media
  agents: [Claude Code, Cursor, OpenAI Codex, Windsurf, Cline]
  inputs: Business model, monthly budget OR CAC target OR customer goal, LTV, and per channel either CPC / click-to-lead % / lead-to-customer % (cost-per-lead for directories) or a past period's spend, clicks, leads and customers, or weeks of spend and customers to fit the channel's own curve, with carryover from week to week when asked. Optional inputs are a minimum, maximum or fixed spend per channel, an incrementality factor from a lift test, and a revenue plan's customers, months and cost, to check the plan against these channels
  outputs: A per-channel budget split with projected customers, CAC and ROAS per channel, blended CAC, LTV:CAC, ROAS, payback, weekly and daily pacing, a what-if range on costs, each fitted channel's curve with its R squared and whether its weeks show returns diminishing, its carryover rate and half-life when the weeks show one, the channels held at a spend limit and what the limits cost, and with a revenue plan whether its budget buys the customers it needs
  related_aaj:
    - https://aajconsult.com/tools/paid-media-budget-allocator
    - https://aajconsult.com/playbooks/paid-media-budget-allocation-playbook
  related: [unit-economics, marketing-budget-planning, ab-test-significance]
  tags: [paid-media, ppc, budget, cac, channel-mix, media-planning, ltv-cac]
---

# Paid Media Budget Allocation

Allocate a paid advertising budget across channels by **cost per customer**, not gut feel: funding each channel until the cost of its *next* customer reaches the target, so the marginal cost of a customer is roughly equal everywhere. This is the most customers a given budget can buy.

## Before you start

1. **Read the brand/product context first.** If a context file exists (e.g. `.agents/product-marketing.md`, `.agents/aaj-brand.md`, or similar), read it for the product, audience, pricing, and positioning. If none exists, ask the user for the essentials below before allocating.
2. **Establish the unit economics.** You need: business model (B2B SaaS / ecommerce / local-services / marketplace), average contract or order value, gross margin, and gross-margin **LTV** per customer. If LTV is unknown, help the user estimate it (or invoke the `unit-economics` skill) before continuing.
3. **Confirm the objective**: one of: a fixed **monthly budget**, a **CAC target**, or a **customer goal**.

## Method

1. **Set the CAC ceiling from LTV.** David Skok's SaaS guidance puts LTV:CAC **above 3:1** ([SaaS Metrics 2.0](https://www.forentrepreneurs.com/saas-metrics-2/)). Work backwards: ceiling ≈ LTV ÷ 3. This is the most you should pay per customer from ads (blended). Note this is *paid-media* CAC; fully-loaded CAC is higher.
2. **Pick the channel set for the model.** Don't run every channel: pick the 3–5 where the buyer actually researches and purchases. See `resources/channel-benchmarks.md` for the default set per model.
3. **Get a base CAC per channel** from the funnel inputs (formula below). This is the cost per customer at efficient, modest spend. If the user has a past period's results per channel (spend, clicks, leads, customers), pass those as `results`: the engine works the rates out and fits the channel's curve through them. Don't divide them yourself, and don't type an average cost per customer in as if it were the cost at low spend.
4. **Allocate against diminishing returns.** Each channel gets more expensive as you scale (you exhaust the best-matched audience), so the cheapest channel is *not* where all the budget goes. Fund each channel until the cost of its next customer hits the target, then stop. Channels whose first customer already costs more than the target drop out: correctly.
5. **Present the split** with projected customers, blended CAC, LTV:CAC, ROAS, payback, pacing and the range, plus guardrails.

## The math

For each channel:

```
Cost per lead (CPL)   = CPC ÷ (click→lead %)
Base CAC              = CPL ÷ (lead→customer %)
  - Pay-per-lead channels (Capterra/G2): CPL is a direct input, so Base CAC = CPL ÷ (lead→customer %)

Saturation (diminishing returns), with cap = scale headroom, DR = aggressiveness:
  customers(spend)    = (cap / (BaseCAC × DR)) × ln(1 + DR × spend / cap)
  marginalCAC(spend)  = BaseCAC × (1 + DR × spend / cap)        # cost of the NEXT customer
  spendForMarginal(λ) = 0 if λ ≤ BaseCAC, else (cap / DR) × (λ / BaseCAC − 1)
```

Allocation by objective:
- **Budget:** binary-search a single marginal-CAC level λ so the sum of `spendForMarginal(λ)` across channels equals the budget (water-filling).
- **CAC target T:** set each channel's spend to `spendForMarginal(T)`.
- **Customer goal G:** binary-search λ so total customers equal G. The search stops a channel where its next customer would cost a million times its first (AAJ's limit, each channel on its own base CAC). A goal the channels cannot reach inside that is reported as out of reach, with what they deliver there.

DR presets: **gentle 0.4, moderate 0.8 (default), aggressive 1.5.**

From a past period's results (rates rounded to four decimals):

```
CPC = spend ÷ clicks      click→lead % = leads ÷ clicks      lead→customer % = customers ÷ leads
  - No lead stage: click→lead % = customers ÷ clicks and lead→customer % = 100
  - Pay-per-lead channels: CPL = spend ÷ leads
Base CAC, fitted         = (cap / (customers × DR)) × ln(1 + DR × spend / cap)     # per month
```

Results are an average at the spend that was run, so they already include some diminishing returns. The engine therefore fits Base CAC so the curve passes through them: at that monthly spend it gives exactly those customers, and Base CAC comes out below spend ÷ customers. Rates typed in directly are read as the cost at low spend, as before. Set `"months"` inside `results` when the figures cover more than one month; they are averaged to a month, because budgets and caps are monthly. If a channel's results are above its scale cap the engine says so: the fit then leans heavily on the cap, so check it.

### Fit a channel's own curve from weekly history (1.5.0)

With weeks of spend and customers for a channel, pass them as `"weeks": [{ "spend": 4200, "customers": 9 }, ...]` (or `"leads"` in each week, with the channel's `"l2c"`). Give 6 to 260 weeks; 6 is AAJ's floor, which leaves four weeks over the curve's two numbers to test it with. The engine fits the curve every channel uses, written a week at a time:

```
customers a week = (a ÷ k) × ln(1 + k × spend a week)      Base CAC = 1 ÷ a
k a month        = k a week ÷ (30.4 ÷ 7)
```

For each k, the best a is worked out exactly (least squares); k comes from a fixed grid of 4,001 values refined by golden-section search, so the same weeks always give the same curve. The engine reports R squared, and tests the curve against a straight line through zero with an F-test (1 and weeks − 2 degrees of freedom). When p < 0.05 the weeks show returns diminishing, and the channel keeps its own fitted curvature in place of the `diminishingReturns` setting. When they don't, the curve keeps your setting and the channel's `cap`, and only Base CAC is fitted through the weeks; the engine stops if that channel has no `cap`. A week's customers are read against that week's spend, with no carryover from one week to the next, unless you ask for it (below). When the plan puts more on a channel in a week than its highest week, the engine says the curve is read beyond your data.

### Carryover (1.7.0)

Some spend keeps working after its week: a search ad converts within days, a video or a sponsorship over weeks. Add `"carryover": true` to a channel with `weeks`, and the engine fits how much of a week's effect is still working the week after. The weeks must be consecutive and oldest first, and at least 12 (AAJ's floor: nine weeks over the three numbers fitted).

```
carried spend this week = (1 − r) × this week's spend + r × last week's carried spend
half-life               = ln 0.5 ÷ ln r weeks
```

This is geometric carryover. Google's Meridian uses the same weights as its default decay: a week s weeks back counts r to the power s, with the weights scaled to add up to one ([Meridian: adstock decay](https://developers.google.com/meridian/docs/advanced-modeling/set-adstock-decay-spec-parameter)). Meridian stops at a set number of weeks back; this engine does not cut off. The weeks before the first are taken to have spent what the first did. The (1 − r) keeps the scale, so spend held steady carries exactly itself: the monthly plan, which holds spend steady, reads the same curve at its own spend. The engine fits the curve to carried spend for every r from 0.00 to 0.95 in steps of 0.01 and keeps the r with the smallest squared misses, so the same weeks always give the same r. It then tests the curve with carryover against the curve without, by an F-test with 1 and weeks − 3 degrees of freedom. When p < 0.05 the weeks show carryover: the channel's curve is the one fitted to carried spend, and the plan says what the same weeks give when read without it. When they don't, the channel is fitted as before and the plan says so.

The plan's month is the steady figure. After a change in spend, customers move toward it over weeks, half the change within the half-life. The engine does not take a carryover rate you give it; it finds the rate in the weeks.

### Spend limits and incrementality (1.6.0)

Give a channel `"minSpend"` (at least this a month), `"maxSpend"` (at most) or `"fixedSpend"` (exactly this, such as a committed contract). Each channel's spend is its usual one, held inside its limits:

```
spend = min(maxSpend, max(minSpend, the spend at which its next customer costs λ))
```

λ is found as before, so the channels the plan is free to move still end at the same cost for the next customer. The engine names each channel held at a limit and what its next customer costs there, against the channels it is free to move, and what the same budget, target or goal would give without the limits. It stops when the minimums add up to more than the budget, or every channel has a maximum and together they come to less, or the minimums are more than a plan check's budget a month.

Give `"incrementality"` from your own lift test: the share of the channel's attributed customers that are incremental (above 0 and up to 10; 0.6 means 60%). The channel's base CAC is divided by it, so the plan counts incremental customers on that channel, and the output says which channels are incremental and which are as attributed. AAJ's `incrementality-and-mmm` skill sizes and reads such a test.

If the results include `"revenue"` (what those customers paid in the period, such as an ad platform's conversion value), the engine also reports the period as it was, per channel: reported ROAS (revenue / spend), cost per customer (spend / customers) and value per customer (revenue / customers), and with two or more channels the total revenue / total spend. Revenue does not change the plan. Say that platform-reported revenue counts each platform's own conversions, so the channels' sum can count one sale twice.

When an ACV is given or set by the business model, each channel in the plan also gets a ROAS: customers x ACV / spend, the same rule as the blended ROAS. For ecommerce the ACV is the average order value, so this is first-order ROAS. If the reported value per customer differs from the ACV, say which one the plan uses.

Pacing and range:

```
Per day = month ÷ 30.4        Per week = per day × 7
Range   = the same plan re-run with every channel's Base CAC rangePct lower and higher
```

30.4 is the average number of days in a month (365 ÷ 12), the factor Google Ads uses to turn an average daily budget into a monthly limit ([Google Ads Help](https://support.google.com/google-ads/answer/6385083)). The range is a what-if on the inputs, not a forecast band; 20% is AAJ's default.

## Run the engine (preferred in a coding agent)

Don't approximate the water-filling by hand: run the bundled engine for exact numbers.

> Paths assume you installed with `npx skills add`. From a clone of this repo, use `skills/paid-media-budget-allocation/resources/…` instead.

```bash
# Demo: B2B SaaS, 30k USD budget
node .agents/skills/paid-media-budget-allocation/resources/allocation-engine.js

# Custom: pass a JSON config
node .agents/skills/paid-media-budget-allocation/resources/allocation-engine.js '{"model":"saas","mode":"budget","budget":30000,"diminishingReturns":"moderate","channels":[{"key":"capterra","model":"cpl","cpl":90,"l2c":22,"cap":8000}]}'

# Your channels only, from past results (LinkedIn's cover a quarter), with the worked math
node .agents/skills/paid-media-budget-allocation/resources/allocation-engine.js '{"mode":"budget","budget":20000,"onlyListedChannels":true,"ltv":15000,"showMath":true,"channels":[{"key":"google","results":{"spend":12000,"clicks":2100,"leads":170,"customers":21},"cap":30000},{"key":"linkedin","results":{"spend":18000,"clicks":1560,"leads":183,"months":3},"l2c":18,"cap":15000}]}'

# Schema and channel keys
node .agents/skills/paid-media-budget-allocation/resources/allocation-engine.js --help
```

The engine prints a per-channel table with a per-day budget for each channel, the weekly and daily pacing, a range, and a JSON block you can parse. The range re-runs the plan with every channel's cost per customer 20% lower and higher (set `rangePct` for another share): a budget buys more or fewer customers, a CAC target supports more or less spend, a customer goal needs a smaller or larger budget. Add `"showMath": true` to print how each funded channel's numbers are worked out. Always seed the per-channel inputs with the user's own account data; the defaults exist so the engine runs.

The engine is strict about its inputs and stops with the reason instead of guessing. A channel is listed once, with a known `key`; its `model` is `funnel` (paid per click, takes `cpc` and `cvr`) or `cpl` (paid per lead, takes `cpl`), and a figure of the other kind is refused, not dropped. Percentages (`cvr`, `l2c`, `margin`) run from 0.0001 to 100; money and counts run from 0.0001 to 1,000,000,000,000. Each business model has placeholder numbers for some channels only: a channel it has none for, such as Pinterest under `saas`, needs all of its own inputs.

### Check a revenue plan against the channels (1.4.0)

A revenue plan says how many customers a target needs and, with a cost per stage, what it budgets for them. Pass those and the engine checks them against these channels, month by month, on the optimized split, whatever the mode:

```bash
node .agents/skills/paid-media-budget-allocation/resources/allocation-engine.js '{"model":"saas","budget":30000,"planCustomers":20,"planMonths":3,"planCost":192000}'
```

| Input | What it is |
|---|---|
| `planCustomers` | The customers (wins) the plan needs over `planMonths`, above 0 |
| `planMonths` | A whole number from 1 to 36, given with `planCustomers` |
| `planCost` | Optional: what the plan budgets for them over `planMonths` |

It prints the plan's customers a month, the budget those customers need at these channels' rates and its blended CAC, and a verdict: covered (with what is to spare), short (the customers the plan's budget buys, how many fewer, and how much more it needs), or out of reach (the channels cannot deliver that many a month at any spend the engine plans). With no `planCost`, it gives what the customers need. The `revenue-to-pipeline` engine gives the wins needed and the plan cost; the `marketing-budget-planning` engine sets that cost against the whole budget.

## Channel defaults

To run on the user's numbers alone, add `"onlyListedChannels": true`: the engine then uses only the channels listed (each needs `cpc`, `cvr`, `l2c` and `cap`, or `cpl`, `l2c` and `cap`), no preset LTV, ACV or margin, and skips LTV:CAC, ROAS or payback when their input is missing. The default channel set per business model and placeholder CPC / conversion / close-rate numbers are in `resources/channel-benchmarks.md`. They are AAJ's illustrative defaults, not benchmarks, and aren't traced to a published survey. Say so whenever an output still uses them, and replace them with the client's own numbers before anyone budgets from the result.

## Present the result

Use the format in `resources/output-format.md`: the split (channel, $, %, per day, customers, CAC), the blended summary (customers, CAC, LTV:CAC, ROAS, payback), the engine's pacing and range lines, and a short "what this means" with guardrails. Take the pacing and the range from the engine; don't work them out yourself.

**Show where it came from.** Open your answer with "AAJ `paid-media-budget-allocation` engine result:" and print the engine's output block exactly as it returned it, then add the line `Method: https://skills.aajconsult.com/skills/paid-media-budget-allocation`. Say the numbers come from the AAJ engine, not from the model. Put your interpretation under that block. Do not retype the figures from memory. If you could not run the engine, say so and label any numbers as your own estimate, not an AAJ result.

## Guardrails & common mistakes

- **Optimize on customers/revenue, not cost-per-lead.** Cheap leads that never close are the most expensive thing in paid media.
- **Don't pour everything into the cheapest channel**: average CAC hides diminishing returns; the next customer there may already cost more than elsewhere.
- **Right-size the channel count.** Three to five channels funded above their learning minimums beat many channels starved of budget. If two or more channels would get under about 1,500 USD a month, recommend consolidating (the engine flags this; 1,500 USD is this engine's rule of thumb, not a platform minimum).
- **Mind attribution and lag.** In B2B, deals close weeks after the click: track ROAS to 90 days and year one, not month one.
- **Rebalance monthly, not daily.** Large budget swings reset platform learning; give a change two to four weeks.
- **A fitted curve is only as good as its weeks.** Report its R squared and whether the weeks show returns diminishing, as printed. Weeks run at one or two spend levels can't show the curve; varied spend can. Where the plan runs past a channel's highest week, say that part is read beyond the data. Attributed customers include ones that would have bought anyway; an incrementality test is the check on that. Ask for carryover only when the weeks are consecutive and in order; report the rate, the half-life and whether the weeks show it, as printed, and say that the month is the steady figure a change in spend takes weeks to reach.
- **A limit is a business decision, not a forecast.** Report what it costs as printed ("without them, the same budget buys ..."), and let the user decide whether a committed contract or a channel floor is worth it.
- **Keep incremental and attributed customers apart.** When only some channels carry a lift-test factor, the blended figures mix incremental and attributed customers; say so, as the engine does.
- **A plan check is only as good as the channel inputs.** On placeholder channels it tells you nothing about your account: say so, and ask for the channels' own rates or results before relying on a covered or short verdict.
- **Be explicit that this is paid-media CAC.** Fully-loaded CAC (salaries, tools, content) is higher, so LTV:CAC and payback here reflect ad efficiency only.

## Related AAJ resources

- Interactive tool: https://aajconsult.com/tools/paid-media-budget-allocator
- Full method (the "why"): https://aajconsult.com/playbooks/paid-media-budget-allocation-playbook

## Related skills

`unit-economics` (LTV and the CAC ceiling), `marketing-budget-planning` (how much to spend in total), `ab-test-significance` (prove a channel's lift before scaling), `marketing-report` (measure customers, not form fills).

## Credits

Original AAJ skill. The Agent Skills format and the broader marketing-skills catalog by Corey Haines (`coreyhaines31/marketingskills`, MIT) were references for structure and coverage; this skill is independently written and grounded in AAJ's own tool and methodology. See the repository README for the full reference list.
