---
name: revenue-to-pipeline
description: >-
  Use when the user wants to work backward from a revenue target to the
  pipeline it takes: how many wins, opportunities, SQLs, MQLs and leads a
  quarter or year needs, per month, from the team's own conversion rates,
  and whether the plan is within reach of today's volume, budget and sales
  team. Also use when the user mentions reverse funnel, demand plan,
  pipeline plan, revenue plan, lead targets, sales capacity, hiring
  plan, "how many leads do we need", "what does the number take", "can we hit the number",
  or a revenue target with no plan behind it. Produces the count needed at
  every stage, a month-by-month plan with the sales cycle, what the plan
  costs against the budget, sales capacity against the target, the hires
  it takes by the month they start, payback, the rate that moves the plan most, the most revenue the numbers support, and
  one verdict.
license: MIT
metadata:
  search_description: "Work back from a revenue target to the leads, opportunities and wins it takes, month by month, and check it against your volume, budget and sales capacity."
  publisher: AAJ
  slug: revenue-to-pipeline
  category: Sales & Pipeline
  phase: Design
  difficulty: Starter
  card: >-
    Turns a revenue target into the pipeline it takes, month by month, and
    checks it against your volume, budget and sales team.
  version: 1.3.0
  topic: sales-pipeline
  secondary_topics: [gtm-growth-planning, analytics-budget]
  agents: [Claude Code, Cursor, OpenAI Codex, Windsurf, Cline]
  inputs: A revenue target for a period, the average deal size, the period length in months, and either stage-to-stage conversion rates or last period's counts at each stage; optionally revenue already expected from open pipeline, the sales cycle in days, a start month, current monthly volumes, the cost of one unit at a stage you track, the budget, gross margin, and the sales team (ramped and ramping reps, annual quota, attainment, and optionally new hires by month, a ramp, yearly attrition and backfill months); or 2 to 6 named segments, each with those inputs of its own, sharing the period
  outputs: Wins, opportunities, SQLs, MQLs and leads needed, exact and rounded up, per period and per month; a month-by-month plan placing the top of the funnel one sales cycle before its wins; the monthly gap at each stage; plan cost, cost per win, budget gap and payback; sales capacity against the target, month by month when hires or attrition are given; the hires that close a capacity gap by the month they start; the plan at 5 points more on each rate; the most revenue the inputs support and what limits it; spend by month; one verdict across the checks; and by segment, each segment's plan with the totals, every stage added over the segments that use it, and one verdict across the segments
  related_aaj:
    - https://aajconsult.com/tools/revenue-to-pipeline-planner
    - https://aajconsult.com/tools/pipeline-forecast-calculator
    - https://aajconsult.com/tools/marketing-budget-calculator
    - https://aajconsult.com/tools/paid-media-budget-allocator
    - https://aajconsult.com/tools/channel-test-budget-calculator
    - https://aajconsult.com/tools/marketing-kpi-report
  related: [pipeline-and-forecast, marketing-report, unit-economics, marketing-budget-planning, paid-media-budget-allocation, channel-selection-and-testing]
  tags: [reverse-funnel, demand-plan, pipeline-plan, revenue-plan, lead-targets, conversion-rates, revenue-target, sales-pipeline, sales-capacity]
---

# Revenue-to-Pipeline

Turn a revenue target into the pipeline it takes, and say whether it is within reach. Start from the new revenue the period has to bring in, divide by the average deal size to get wins, then walk up the funnel one stage at a time with the team's own conversion rates: opportunities, SQLs, MQLs, leads. The answer is a plan per month, placed one sales cycle ahead of the wins it feeds, tested against what the funnel produces today, what the plan costs against the budget, and what the sales team can close.

The rates are the user's, always, and so are costs, quota and attainment. The engine has no conversion rates and no benchmarks of its own, because a rate from someone else's funnel makes a plan that looks precise and is wrong.

## When to use

A founder or marketing lead has a number for the quarter or the year and needs to know what it takes at each stage, when the top of the funnel has to be built, what it costs, and whether the team can close it. Or they have a plan and want to know which check it fails.

For a weighted forecast of the deals already open, use `pipeline-and-forecast`. For last period's report, use `marketing-report`.

## Before you start

1. **Read the brand/product context first.** If `.agents/product-marketing.md` or `.agents/aaj-brand.md` exists, read it for the sales motion and stages. If not, ask.
2. **Get the user's own rates.** Either the stage-to-stage rates they already track, or last period's counts at each stage (the same names as `marketing-report`: leads, mqls, sqls, opps, wins). Use the last two quarters where possible; one quarter can be noisy. Never fill in a rate the user did not give.
3. **Use the stages the team actually has.** Some teams have no MQL stage. Any of leads, mqls, sqls, opps, wins in that order works, as long as it ends at wins.
4. **Pin down new revenue.** The target and the deal size must both be new revenue (new logos or new ARR), not renewals.

## Method

**The math.**

```
still to win    = target - revenue already expected from open pipeline (never below 0)
wins needed     = still to win / average deal size
stage needed    = needed at the next stage / rate from this stage to the next
rounding        = each count rounds UP from the whole number below it; the exact figure is kept
per month       = rounded count / months in the period, an average to one decimal
monthly gap     = per-month need - current monthly volume
largest gap     = the stage furthest short, as a share of its own need
rates from counts = next stage's count / this stage's count, last period
```

**Why round up at every stage.** You cannot win 0.4 of a deal. Rounding wins up and then working up the funnel from the whole number gives the volume that, at the user's rates, produces whole wins. The exact figure sits beside it so the reader can see what rounding added.

**Why per month is an average.** Rounding every month up again would overstate a small stage: 5 wins in a year is 0.4 a month, not 1. The period's count is the whole-number commitment; the monthly figure spreads it evenly.

**Why the largest gap is relative.** A shortfall of 80 leads and a shortfall of 7 opportunities are not comparable in count. As a share of each stage's own need, they are.

**Month by month.** With a sales cycle (days from the top stage to a win), the engine turns the cycle into whole months (days / (365/12), rounded), spreads the wins evenly over the period, gives each month's wins their share of the top stage, and places that share one cycle earlier. It shows how much of the top of the funnel has to exist before the period starts, and labels months from a start month such as 2027-01 when given. With a cost, the plan cost is placed in the month the top-stage volume it pays for is created, so it also shows how much spend goes out before the period starts. It never reads the clock, and it treats every deal as taking the same time.

**Cost, budget and payback.** With the cost of one unit at a stage the team tracks (a lead, an opportunity, or a win), the plan cost is that stage's count times its cost, and cost per win is the plan cost over the wins. With a budget, the gap and the share covered. With gross margin: on recurring deals, payback months (cost per win over a month's gross profit on the deal size); on one-time deals, whether each win earns back its cost.

**Sales capacity.** Capacity is (ramped reps + ramping reps x the share of a full quota they carry) x annual quota / 12 x months x attainment, all the user's own figures. It is compared with the whole target, because reps close the deals already open too, and a shortfall is stated in money and in ramped reps at that rate.

**The team month by month (1.2.0).** With new hires by month or yearly attrition, the engine counts the team month by month, from the user's own figures. A new rep ramps on the user's profile (the share of a full quota in each month of tenure) or on a straight line over the months they give (`k / (N + 1)` in month k of N). Yearly attrition becomes a monthly share, `1 - (1 - yearly)^(1/12)`, so twelve months lose exactly the yearly share. Each month every rep carries their share, then the team loses that month's attrition; with a backfill time, a seat left at the end of a month is filled that many months later and the replacement ramps. Leavers and replacements are expected counts, not whole people. Capacity is the sum of the months.

**Hire by when.** With a ramp and a capacity gap, the engine shows how many more hires close the gap by the month they start, from up to 6 months before the period through its third month: the gap over what one hire starting that month brings in during the period, with its ramp, attrition and replacement, rounded up. A hire before the period is counted from the period's first month. This is the hiring answer; the ramped-rep count only says how big the gap is at full productivity.

**Levers.** For each rate, the plan again with that one rate 5 points higher: the top-of-funnel count and, with a cost, the plan cost. The step is AAJ's, the same as `pipeline-and-forecast`, not a benchmark.

**What the numbers support.** The most revenue each check allows: today's monthly volume at each stage carried down the funnel over the period at the team's rates (the lowest stage counts), the wins the budget buys at the exact cost per win, and sales capacity. The lowest of these is the target the numbers can carry, named with the limit that sets it.

**The verdict.** Every check that has its inputs passes or falls short: pipeline volume (current monthly volumes), budget, sales capacity, and on one-time deals, cost per win. Within reach means every check given passes. With no checks, the output says it is a plan only and names the inputs that would test it.

**By segment (1.3.0).** A company that sells to more than one kind of buyer rarely has one funnel. With `segments`, each of 2 to 6 named segments is a plan of its own: its target, deal size, rates or counts, expected revenue, sales cycle, current volumes, cost, budget, margin and team with its own ramp. Segments may use different stages. Only the period length, its label, the start month and the currency are shared. The engine plans each segment exactly as it would alone, then adds them up: targets, revenue still to win, wins, each stage over the segments that use it, plan cost and budgets, what the teams can close, the most the numbers support, and wins and spend by month. The verdict is short if any segment is short on a check.

Nothing is shared between segments. A rep closes in one segment only, so a capacity gap is the short segments' gaps added up, never netted against another team's room. When the total is covered but a segment is not (the numbers support the total target, or the budgets cover the plan costs together), the engine says so: the split is the user's to change.

**What the engine does not do.** It does not judge whether the rates, costs or quota are good, and it does not forecast open deals. Expected revenue from open pipeline is the user's own figure, subtracted as given.

## Workflow

**Step 1: Gather the target, deal size and period.** Confirm the target is new revenue.

**Step 2: Gather the rates.** Typed rates, or last period's counts at each stage. Ask which stages the team uses.

**Step 3: Add what tests the plan.** Revenue already expected from open pipeline (a weighted figure, from `pipeline-and-forecast` if there is none), the sales cycle in days and a start month, what each stage produces per month now, the cost of one unit at a stage the team tracks and the budget, gross margin and whether deals recur, and the sales team: ramped and ramping reps, annual quota and expected attainment, and for a hiring plan, new hires by month, the ramp (months to full quota, or the share in each month), yearly attrition and backfill months. Each one adds a check; none is required.

**Step 3b: Ask whether one funnel fits.** If the team sells to segments with different deal sizes, rates or cycles (SMB and enterprise, new business and expansion, two regions), gather Steps 1 to 3 for each segment and pass them as `segments`. Do not average the segments into one funnel: a blended rate plans the wrong volume for both.

**Step 4: Run the engine.**

**Step 5: Read the plan.** Lead with the verdict and the check that falls furthest short, then the month-by-month plan and the lever that moves it most.

## Run the tool

```
node resources/pipeline-plan.js --demo
node resources/pipeline-plan.js '{"target":600000,"dealSize":25000,"periodMonths":3,"rates":{"leadsToSqls":0.12,"sqlsToOpps":0.4,"oppsToWins":0.25}}'
node resources/pipeline-plan.js '{"periodMonths":3,"segments":[{"name":"SMB","target":240000,"dealSize":12000,"rates":{"leadsToSqls":0.1,"sqlsToOpps":0.5,"oppsToWins":0.3}},{"name":"Mid-market","target":360000,"dealSize":45000,"last":{"sqls":80,"opps":40,"wins":10}}]}'
node resources/pipeline-plan.js --help
```

`run(config)` returns each stage's rate to the next, the count needed (exact and rounded up), the monthly volume, the monthly gap when current volumes are given, the stage with the largest relative gap, the lead-time statement, the month-by-month schedule, cost and budget, sales capacity, the levers, the verdict and notes. It rejects unknown fields, non-numbers, rates above 1, a broken chain of rates, counts that grow down the funnel, giving both typed rates and last period's counts, a cost at a stage outside the plan, a budget or margin with no cost, a sales team with no reps or no quota, hires with no ramp or over more months than the period, both ramp forms at once, a ramp share above 1, attrition of 1 or more, and a backfill time with no attrition. With `segments` it returns each segment's plan in that shape under its name and share of the target, and a roll-up with the totals, the stage totals, cost and budget, capacity, the most supported, wins and spend by month, and the verdict across the segments. It rejects fewer than 2 or more than 6 segments, a segment with no name or a name used twice, a plan's own fields beside `segments`, and a shared field inside a segment; a fault in a segment's plan carries its name.

## Reference

The free browser version is at https://aajconsult.com/tools/revenue-to-pipeline-planner and runs the same engine.

## Present the result

1. **The verdict**: within reach, short on some checks, or a plan only, and for each check that falls short, by how much. Then the most revenue the numbers support and the limit that sets it: the number the team can commit to today.
2. **The plan**: per stage, the count needed for the period and per month.
3. **Month by month**, when a sales cycle was given: how much of the top of the funnel has to exist before the period starts.
4. **Cost, budget and capacity**, when given, with the team by month and the hires it takes by the month they start, and the lever that moves the plan most.
5. **The notes**: where the rates came from and what rounding added.

By segment, lead with the verdict across the segments and name the segment that is short and on which check. Then the by-segment table and the stage totals, and each segment's own plan only as far as the user needs it. If the engine says the total is covered but a segment is not, say that plainly: it is a question about the split, not the total.

**Show where it came from.** Open your answer with "AAJ `revenue-to-pipeline` engine result:" and print the engine's output block exactly as it returned it, then add the line `Method: https://skills.aajconsult.com/skills/revenue-to-pipeline`. Say the numbers come from the AAJ engine, not from the model. Put your interpretation under that block. Do not retype the figures from memory. If you could not run the engine, say so and label any numbers as your own estimate, not an AAJ result.

## Guardrails & common mistakes

- **Never supply a conversion rate.** If the user has no rates and no counts, ask for last period's counts. Do not quote an industry rate as if it were theirs.
- **Do not plan from one great quarter.** Use rates the team has held for at least two quarters where it can.
- **Do not subtract the full value of open deals.** Expected revenue from open pipeline must be weighted, or the plan understates what is needed.
- **Do not mix renewals into the target or the deal size.** This plans new revenue.
- **Do not read the gap as a diagnosis.** The stage furthest short of plan is where volume is missing, not proof of why. Look at that stage before acting.
- **Say the lead time is an assumption.** Real cycles vary; a single cycle length is a planning simplification.
- **Never supply a cost, quota, attainment, ramp, attrition or backfill time.** They are the user's own figures, like the rates. Ask for them; do not fill them in.
- **Do not add segments up yourself, and do not blend them.** Pass each segment's own numbers as `segments` and report the totals as printed. A stage total counts only the segments that use that stage, and a capacity gap in one segment is not covered by room in another.
- **Do not read the ramped-rep count as a hiring plan.** It is the gap at full productivity. With a ramp, the hire-by table is the plan: a new hire ramps first, so it takes more hires the later they start.

## Related AAJ resources

- The free tool: https://aajconsult.com/tools/revenue-to-pipeline-planner
- Weighted forecast of open deals: https://aajconsult.com/tools/pipeline-forecast-calculator
- What the plan's cost looks like as a marketing budget: https://aajconsult.com/tools/marketing-budget-calculator
- Splitting the paid part of the plan across channels: https://aajconsult.com/tools/paid-media-budget-allocator
- Sizing a test before the plan leans on a new channel: https://aajconsult.com/tools/channel-test-budget-calculator
- Last period's funnel report: https://aajconsult.com/tools/marketing-kpi-report

## Related skills

- `pipeline-and-forecast`: the weighted forecast of open deals, and the expected revenue this plan subtracts
- `marketing-report`: last period's funnel counts, which give the rates
- `unit-economics`: whether each win at this deal size pays back what it costs
- `marketing-budget-planning`: the plan's cost set against stage ranges and survey means
- `paid-media-budget-allocation`: the paid part of the plan's cost, split across channels
- `channel-selection-and-testing`: what a test of a new channel costs before the plan relies on it

## Credits

Original AAJ skill. The Agent Skills format and the marketing-skills catalog by Corey Haines (`coreyhaines31/marketingskills`, MIT) were references for structure and coverage; this skill is independently written. See the repository README for the full reference list.
