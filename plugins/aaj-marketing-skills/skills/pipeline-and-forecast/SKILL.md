---
name: pipeline-and-forecast
description: >-
  Use when the user wants to forecast sales or check pipeline health: whether
  there's enough pipeline to hit the number and what's likely to close. Also use
  when the user mentions sales forecast, pipeline coverage, weighted pipeline,
  quota attainment, pipeline gap, commit vs best case, coverage ratio, or "will
  we hit our number." Produces a weighted forecast (commit vs best case), a
  pipeline coverage ratio against the target, the gap, how much new pipeline
  is needed, and the SQLs, MQLs and leads it takes.
license: MIT
metadata:
  search_description: "Forecast sales and check pipeline health: a weighted forecast, coverage against your target, the gap, and how much new pipeline you need."
  publisher: AAJ
  slug: pipeline-and-forecast
  category: Sales & Pipeline
  phase: Execute
  difficulty: Intermediate
  card: >-
    Weights pipeline by stage and says whether coverage is real.
  version: 1.8.0
  sprint: unit-economics-retention
  topic: sales-pipeline
  secondary_topics: [analytics-budget]
  agents: [Claude Code, Cursor, OpenAI Codex, Windsurf, Cline]
  inputs: The target or quota, the open deals (amount, stage or probability, and close date if you have it) or a total per stage, the stage-to-probability mapping, and the win rate. Revenue closed won so far, the period end, today's date, a slip rate and an average deal size are optional, and so are each deal's last activity and created dates with your own thresholds for a stale or long-open deal, each deal's forecast category from the CRM, a group to roll up by (an owner, a region, a product) and a second level under it (the owner under a region), an earlier export of the open deals to compare with, and past periods' calls with what closed.
  outputs: A weighted forecast (commit vs best case), coverage of what is left to close, gap to target, new pipeline, wins and deals needed, the chance of reaching the target, the deals the forecast leans on, stale and long-open deals with the forecast without them, the team's call from the CRM's forecast categories beside the weighted forecast with the deals where the two disagree, a roll-up by owner or any other group, two levels deep with subtotals when asked (region, then owner), what changed since an earlier export (new, pulled in, raised, cut, pushed out, won, lost), the SQLs, MQLs and leads it takes, your track record (what closed against each past call) with today's figure on that record, and the recommended lever.
  related_aaj:
    - https://aajconsult.com/tools/pipeline-forecast-calculator
    - https://aajconsult.com/resources/sales-pipeline-forecast-tracker
    - https://aajconsult.com/playbooks/pipeline-coverage-forecasting
  tags: [forecast, pipeline-coverage, weighted-pipeline, quota]
---

# Pipeline & Forecast

See whether the pipeline can actually hit the target: weighted forecast, coverage, the gap, and how much new pipeline to build.

## When to use

When forecasts are sandbagged or wishful and you want a grounded number, when you need to know whether there's enough pipeline to make quota, when deciding whether to add pipeline or push the deals you have, or for board/quota reporting.

## Before you start

1. **Read the brand/product context first.** Pull any relevant goals/targets from `.agents/product-marketing.md`. If none exists, ask the user.
2. **Gather inputs:** the target or quota for the period, the open deals (amount and stage, plus the close date if the CRM has one), the stage-to-probability mapping (from `sales-process-design` or historical conversion, not optimism), and the win rate. If stages and probabilities aren't defined, run `sales-process-design` first. Ask what has already closed won this period, when the period ends and what today's date is: the engine uses all three and never reads the clock.
3. **Confirm the objective:** a defensible number and the right lever to pull. (For LTV/CAC/payback questions, that's `unit-economics`.)

## Method

Start from what has already closed won, and weight the open pipeline by real stage probabilities to get an expected forecast. Then compare open pipeline to what is left to close as a coverage ratio against what your own win rate requires (1 ÷ win rate: arithmetic, not a borrowed benchmark). With close dates and a period end, a deal dated after the period is left out and reported on its own line, and a deal whose date has passed is counted and flagged. Separate commit (near-certain) from best case (everything open) so the number is honest, and name the lever. If half or more of the pipeline sits in early stages, advance existing deals first, because new pipeline enters at the first stage and mostly closes next quarter; build pipeline if coverage is thin and the pipeline isn't top-heavy; improve conversion if coverage is fine but the forecast is short. A weighted forecast that clears the target with little commit is on track only on average, not committed.

A weighted forecast is an average, and a pipeline of a few large deals rarely lands on its average. So with one row per deal the engine also works out the chance of reaching the target: the probability that the deals that close add up to what is left, with each deal closing on its own at its probability. It is worked out from the combinations of outcomes, not simulated, so the same input always gives the same answer. Up to 20 uncertain deals give an exact figure. A larger pipeline gives an exact figure when its amounts fit a table of their common unit, and otherwise a range that contains the exact figure; the output says which. The range is the tightest of three proved bounds: the table with every amount rounded down and then up, Hoeffding's inequality (W. Hoeffding, 1963), and the Berry-Esseen inequality with a constant of 0.56 (I. G. Shevtsova, 2013, proves 0.5583). The work is capped, so thousands of deals are answered at once. When the range would be wider than 20 points, the engine prints "not worked out" in place of a figure. It prints "0%" or "100%" only when that is certain; otherwise the ends read "under 1%" and "over 99%". Deals that depend on the same budget or the same champion move together, which makes the real spread wider than the figure suggests; say so when you report it.

## Workflow

1. **Gather the target, what has closed won, and the open pipeline:** deals with amount, stage and close date.
2. **Apply stage→probability weights** from real conversion history to get the weighted forecast.
3. **Compute coverage** = open pipeline ÷ what is left to close (the engine flags it against ~1/win-rate).
4. **Compute the gap** and the new pipeline needed = gap ÷ win rate.
5. **Separate commit from best case.**
6. **Read the flags:** deals after the period, deals with no close date, and deals whose close date has passed. With the user's own thresholds, add deal health: deals with no activity for longer than `staleAfterDays`, and deals open longer than `agedAfterDays`. Then read the forecast without the flagged deals. With the CRM's forecast categories on the deals, read the team's call beside the weighted forecast, and the deals where the call and the probability disagree. With a group on each deal, read the roll-up: which owner, region or product the forecast leans on. With a subgroup as well, read it two levels deep: each region's subtotal, and the owners under it. With an earlier export as `previous`, read what changed: the period's pipeline then and now, and each step between them with the deals behind it.
7. **Work back to the leads** when the user has conversion rates: give `funnel` and report the SQLs, MQLs and leads the deals to add need, and which rate saves the most.
8. **Name the lever** and present the result.

## The framework

```
weighted forecast = closed won + Σ (deal amount × probability)
coverage          = open pipeline ÷ (target − closed won)
required coverage ≈ 1 ÷ win rate
gap               = target − weighted forecast
new pipeline need = gap ÷ win rate
commit            = closed won + Σ amount for deals at probability ≥ 0.75
best case         = closed won + Σ amount (all open)
wins needed       = gap ÷ average deal size, rounded up
SQLs needed       = deals to add ÷ SQL-to-opportunity rate   (then MQLs, then leads, the same way)
chance of target  = P(closed won + Σ amount of the deals that close ≥ target)
stale             = open deal with asOf − lastActivity > staleAfterDays   (your threshold)
long open         = open deal with asOf − created > agedAfterDays          (your threshold)
pipeline now      = pipeline then + new + pulled in + raised − cut − pushed out − won − lost − left
                    (open deals in the period, each in whole cents, so the steps add up exactly)
without flagged   = closed won + Σ (amount × probability) over open deals not stale,
                    not long open and not past their close date
called commit     = closed won + Σ amount of open deals the CRM puts in Commit   (the team's call)
  with best case  = called commit + Σ amount of open deals in Best case
call disagrees    = open deals in Commit below 0.75, and open deals at 0.75 or more not in Commit
by group          = per group: open deals, Σ amount, Σ (amount × probability), commit at 0.75 or more
  by subgroup     = the same per subgroup inside each group; the group's row is their subtotal
```

With no closed won figure, closed won is 0 and every line is the same as before 1.1.0. A deal's probability is its stage's, unless the deal carries its own.

## Run the tool

> Paths assume you installed with `npx skills add`. From a clone of this repo, use `skills/pipeline-and-forecast/resources/…` instead.

```bash
node .agents/skills/pipeline-and-forecast/resources/forecast.js --input=pipeline.json
node .agents/skills/pipeline-and-forecast/resources/forecast.js  # built-in demo
node .agents/skills/pipeline-and-forecast/resources/forecast.js --help
```
Anything else on the command line stops with a message. The engine never answers a mistyped command with the demo's figures.

Input JSON: `{ "target": 500000, "winRate": 0.25, "stageProbabilities": { "Proposal": 0.5, ... }, "deals": [ { "name": "Prospect A", "amount": 60000, "stage": "Proposal", "closeDate": "2026-12-18" } ] }`. In place of `winRate`, you can give `wonDeals` and `lostDeals`, the deals closed won and closed lost over the same past period, and the engine works out the win rate; use this when the counts come from a CRM.

Optional inputs, all added in 1.1.0. Leave them out and the output is the same as before, with new lines after the gap.

| Input | What it is | What it changes |
|---|---|---|
| `closedWon` or `closedWonDeals` | Revenue already closed won this period, as a figure or as the deals `[{ name, amount }]`, which the engine adds up | The forecast, commit and best case start from it, and coverage is measured on what is left to close |
| `deals[].closeDate` | The deal's close date, `YYYY-MM-DD`; a longer ISO timestamp is read by its first ten characters | A month-by-month view |
| `periodEnd` | The last day of the period | Deals dated after it are left out and reported on their own line, by name |
| `asOf` | Today's date | Open deals whose close date has passed are flagged, by name. The engine never reads the clock |
| `deals[].probability` | The deal's own probability, 0 to 1, as CRMs store one per deal | It takes the place of the stage's. With one on every deal, `stageProbabilities` can be left out |
| `stageTotals` | `{ stage: amount }`, in place of `deals`, when all you have is a total per stage | The outputs that need deals (dates, the chance, the largest deals) are left out |
| `slipRate` | The share of the open forecast you expect to slip past the period, 0 to 1 | A what-if line. Nothing else moves |
| `averageDealSize` | The size of a typical won deal | Wins needed and deals to add. With deals and no value here, the engine uses the average of the open deals and says so |
| `staleAfterDays` with `deals[].lastActivity` (1.4.0) | Your own threshold in whole days, 1 to 3,650, and each deal's last activity date. Needs `asOf` | Open deals with no activity for longer are flagged, by name, and still counted. Deals with no date are not checked, and the count of them is printed |
| `agedAfterDays` with `deals[].created` (1.4.0) | Your own threshold in whole days, 1 to 3,650, and each deal's created date. Needs `asOf` | Open deals open for longer are flagged, by name, and still counted |
| `deals[].category` (1.5.0) | The forecast category the CRM holds for the deal, such as Commit, Best case, Pipeline or Omitted (HubSpot calls it Not forecasted, and its API returns `OMIT`, read as Omitted since 1.6.0) | Open deals in the period summed by category; the team's call (closed won + Commit, and with Best case) beside the weighted forecast; and, by name, deals called Commit below 75% and deals at 75% or more not called Commit. Other category names are listed as given |
| `deals[].group` with `groupBy` (1.5.0) | Any label on each deal to roll up by: an owner, a region, a product. `groupBy` names it, such as "Deal owner" | Per group, largest weighted first: open deals, amount, weighted forecast and commit, and called commit when categories are given. Fifteen groups are listed; the rest are added up on one line |
| `deals[].subgroup` with `subgroupBy` (1.8.0) | A label under the deal's `group`: the owner under a region, the rep under a manager. `subgroupBy` names it. Needs a `group` on at least one deal | Under each group, its subgroups the same way, largest weighted first, so the group's row is their subtotal. Ten a group are listed; the rest are added up on one line. A subgroup is read inside its group, so one owner in two regions is two rows |
| `previous` with `deals[].id` (1.6.0) | The earlier export: `{ "asOf": "2026-11-15", "deals": [{ id, name, amount, closeDate }] }`, the open deals as they stood that day. Needs `asOf` and `periodEnd`. `id` is the CRM's record ID | The open deals in the period then and now, and every step between: new, pulled into the period, amounts raised, amounts cut, pushed out of the period, closed won, closed lost, and left without either. Each step names up to ten deals, largest first. Deals are matched by `id` when every deal in both lists has one, and by name otherwise; a name or id used twice in one list is refused |
| `closedDeals` (1.6.0) | The deals closed since the earlier export: `[{ id, name, outcome: "won" or "lost" }]`, as the CRM marks them | Tells won from lost. A deal no longer open is won or lost by this list, then won if it is in `closedWonDeals`, and otherwise "left, not won or lost". A deal here that is also open is refused |
| `history` with `historyOf` (1.7.0) | 2 to 24 past periods, each `{ "period": "2026-Q2", "forecast": 640000, "closed": 655000 }`: the call made at the same point in that period as today, and what closed by its end. `historyOf` says which of today's figures those calls compare with: `"weighted"` (the default), `"commit"`, or `"called"` (the team's call; needs `category`) | Closed ÷ called and the miss for each period; the average, the bias (above 0, the team calls low), and the spread; and today's figure times the average, the lowest and the highest, against the target. The verdict and the lever stay on the weighted forecast |
| `funnel` | Your conversion rates: `{ "sqlToOpportunity": 0.5, "mqlToSql": 0.3, "leadToMql": 0.4 }`, fractions above 0 and up to 1 | The SQLs, MQLs and leads the deals to add need, each rounded up from the exact figure, and for the win rate and each rate, how many fewer 5 more points would need. A rate needs the ones below it |

It prints the weighted forecast, commit vs best case, the early-stage share, coverage ratio with a healthy/thin flag, the gap, the new pipeline needed, wins needed and deals to add, the chance of reaching the target, the largest deals by weight with the forecast without each, and the recommended lever, then the same figures as a `--- JSON ---` block. Use these exact numbers; don't restate them from memory.

Limits, added in 1.3.0:

- **Money is read to the cent and compared to the cent.** A forecast within half a cent of the target is on target. A figure a few cents off the target is printed to the cent, so it never reads as the target itself.
- **`target` and `averageDealSize`** are from 1 to 1,000,000,000,000. Amounts and `closedWon` are from 0 to the same ceiling.
- **The win rate and each funnel rate** are 0.0001 (0.01%) or more.
- **Every deal is an object with a stage or its own probability.** A row that is not a deal is refused by its place in the list. A deal with no stage is refused by name.
- **Stage names** match whatever their capitals and spacing. Two stages that differ only in that are refused.
- **A deal's name is printed on one line.** Line breaks and runs of spaces become one space, and a name longer than 80 characters is cut.
- **A share that sits just off a threshold** is printed with the decimals that show which side it is on: an early-stage share of 49.96% never reads 50%, and thin coverage never reads the same as the coverage needed.

## Reference

The forecast engine and its input shape live in `resources/forecast.js`. Stage probabilities should come from `sales-process-design` or historical conversion data.

## Present the result

- **Closed won so far** and what is **left to close**, when given.
- **Weighted forecast**, with **commit vs best case.**
- **Coverage ratio** against what is left to close, with a healthy/thin flag.
- **Gap to target**, **new pipeline needed** at the current win rate, and the **wins needed** at the average deal size.
- With a `funnel`: the **SQLs, MQLs and leads** the deals to add need, and the **rate that saves the most** at the top. Say that new leads take a full sales cycle to close, so for this period a rate usually moves the number sooner than more leads.
- The **chance of reaching the target**, with its assumption in the same sentence: each deal closes on its own. It is one figure, a range, or "not worked out"; report it as printed and do not narrow a range yourself.
- The **flags**: deals after the period, deals with no close date, deals whose close date has passed. The engine names up to ten deals behind each, largest first; report them as printed and do not work out from the dates which deals are meant.
- With a threshold: the **stale** and **long-open** deals, and the **forecast without the flagged deals**, with the thresholds named as the user's own. Never suggest a threshold as a benchmark: the engine holds none, and neither should the answer.
- The **largest deals by weight**, and what the forecast is without each.
- With an earlier export: the **pipeline then and now**, each step between them, and the deals behind each step, as printed. A deal that leaves is taken out at its earlier amount.
- With a track record: **closed ÷ called** for each past period, the **bias**, and **today's figure on that record** with its range, as printed. Say that it holds only if each past call was made at the same point in its period as today's.
- The **recommended lever**: advance deals, build pipeline or improve conversion.

**Show where it came from.** Open your answer with "AAJ `pipeline-and-forecast` engine result:" and print the engine's output block exactly as it returned it, then add the line `Method: https://skills.aajconsult.com/skills/pipeline-and-forecast`. Say the numbers come from the AAJ engine, not from the model. Put your interpretation under that block. Do not retype the figures from memory. If you could not run the engine, say so and label any numbers as your own estimate, not an AAJ result.

## Guardrails & common mistakes

- **Probabilities must come from real conversion history.** Flag clearly when they're assumed: an optimistic forecast is just a wish.
- **Keep commit and best case separate.** Reporting only the upside is how forecasts miss.
- **Fit the coverage to the win rate.** The common 3× rule of thumb assumes about a one-in-three win rate; at a 10% win rate you need about 10×.
- **Mark assumed inputs as assumptions** so no one mistakes the model for a promise.
- **Pass the rows, not your own sums.** Give `closedWonDeals` and the engine adds them; give `wonDeals` and `lostDeals` and it divides. If all you have is a total per stage, pass `stageTotals`; do not invent deals to fill the list.
- **Give the dates.** Pass `periodEnd` and today's date as `asOf`. Without them every open deal counts as closable this period, and best case and coverage overstate what can land.
- **The chance assumes deals close independently.** Report it with that sentence. It is not a promise, and a pipeline where several deals hang on one buyer is riskier than the figure says.
- **A slip rate is the user's own estimate.** Ask for it; never supply a benchmark for it.
- **The team's call is the CRM's, not the engine's.** Report the called commit beside the weighted forecast and the engine's commit, never in place of them. A deal called Commit below 75%, or at 75% or more and not called Commit, is a question for the deal owner, not proof either way.
- **Roll up by a group the user names.** Pass the CRM's owner, region or product as `group` and its name as `groupBy`; do not sum by group yourself. For a sales hierarchy, put the top level in `group` (the region or the manager) and the level under it in `subgroup` (the owner); report the subtotals as printed.
- **A track record needs like-for-like calls.** Ask for the call made at the same point in each past period (week 2 of the quarter, say) and the same figure as today's. Pass the periods as given; do not work out accuracy or bias yourself, and do not present the record-adjusted figure as the forecast.
- **Compare two exports of the same pipeline, in the same way.** Match by the CRM's record ID when the exports have it: two deals with one name are refused, not guessed. Pass the closed deals as `closedDeals` with the CRM's outcome; do not decide yourself which deals were won or lost, and do not add up the steps yourself.
- **Stale and long-open thresholds are the user's own.** Ask how many days without activity, and how long open, their team treats as a warning. The engine holds no default, and a deal past a threshold is still counted: the forecast without flagged deals is a what-if, not a correction.

## Related AAJ resources

- AAJ tools: https://aajconsult.com/tools.

## Related skills

`sales-process-design`, `target-account-list`, `unit-economics`, `marketing-budget-planning`, `revenue-to-pipeline`, `funnel-leak-finder`

## Credits

Original AAJ skill. The Agent Skills format and the marketing-skills catalog by Corey Haines (`coreyhaines31/marketingskills`, MIT) were references for structure and coverage; this skill is independently written. See the repository README for the full reference list.
