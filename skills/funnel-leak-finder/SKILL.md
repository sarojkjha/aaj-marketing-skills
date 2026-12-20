---
name: funnel-leak-finder
description: >-
  Use when the user wants to know which funnel stage is costing them wins,
  purchases, paid subscribers or the last stage of their own funnel: after a
  weak month or quarter, before a pipeline review, or when deciding where to
  spend fix-it effort. Also use when the user mentions funnel leak, where the
  funnel leaks, conversion drop, stage conversion, MQL to SQL rate,
  add-to-cart or checkout rate, install to paid, biggest drop-off, "why did
  wins fall", or "which stage should we fix". Works for a B2B funnel, an
  ecommerce store, a subscription app, or a funnel of 3 to 8 stages with the
  user's own names. Compares each stage's rate with a baseline the user gives
  (last period or their own targets), counts what each shortfall cost, ranks
  them and flags changes that may be noise. Never names a leak from raw
  drop-off. Its leak report sizes the A/B test that would confirm a fix at
  each short step, lists the fixes found with other checks in the order of
  what their step lost, and reads each test once it has run: won, lost or
  not yet read.
license: MIT
metadata:
  search_description: "Find the stage of a B2B, ecommerce, app or custom funnel that cost you the most, against last period or your own targets, with a noise check."
  publisher: AAJ
  slug: funnel-leak-finder
  category: Analytics & Experimentation
  phase: Diagnose
  difficulty: Starter
  card: >-
    Names the stage that cost the most against your own baseline, in a preset
    funnel or your own stages, never from raw drop-off, and flags changes that
    may be noise.
  version: 1.6.0
  topic: analytics-budget
  secondary_topics: [sales-pipeline, website-conversion]
  agents: [Claude Code, Cursor, OpenAI Codex, Windsurf, Cline]
  inputs: This period's funnel counts for one of three funnels, B2B (sessions, leads, MQLs, SQLs, opportunities, wins), ecommerce (sessions, product page views if you have them, add to cart, checkout, purchases) or subscription app (installs, sign-ups, activated, started trial if you have it, paid), or 3 to 8 stages with your own names; at least 3 consecutive stages, and a baseline, which is last period's counts or your target rate per stage, with where the targets come from; optionally revenue per win, purchase, paid subscriber or one of your own last stage, and your margin on it; optionally the fixes found with other checks, each under its step, and the A/B tests run of them, each version's visitors and conversions
  outputs: Each stage's rate against its baseline in points and relative terms, the wins, purchases or paid subscribers (and revenue and profit) each shortfall cost, the stages ranked, the leak named, a noise check per stage, and a plain statement when no baseline was given; the leak report, with the A/B test size that would confirm a fix at each short step and the fixes from other checks in the order of what their step lost, and each test read as won, lost, no clear difference, not yet read, or check the split
  related_aaj:
    - https://aajconsult.com/tools/funnel-leak-finder
    - https://aajconsult.com/tools/marketing-kpi-report
    - https://aajconsult.com/tools/pipeline-forecast-calculator
  related: [marketing-report, pipeline-and-forecast, ab-test-significance, lead-handoff-sla, website-conversion-audit]
  tags: [funnel, conversion-rate, funnel-leak, stage-conversion, mql-to-sql, pipeline, diagnostics, ecommerce, subscription-app]
---

# Funnel Leak Finder

Names the funnel stage that cost the most wins this period, measured against a baseline the user gives. It never names a leak from raw drop-off.

It reads three funnels: B2B (the default), an ecommerce store and a subscription app, and a funnel with the user's own stage names. The method is the same for all of them. Below, "wins" means the last stage of the funnel: wins, purchases, paid subscribers or the user's own last stage.

Raw drop-off misleads for two reasons. Each stage's rate has its own scale: sessions to leads might be 2% while opportunities to wins is 25%, so the top of the funnel will show the biggest drop whether or not anything is wrong there. And in a funnel, wins are the top-of-funnel count times every stage rate, so a 10% relative lift at any stage gives the same 10% more wins. The only useful question is which stage fell short of what it should have done, and what that shortfall cost.

## When to use

Wins or pipeline fell and the user wants to know where; a monthly or quarterly review needs "where the funnel leaks"; or the user is about to spend effort on one stage and wants to check it is the right one.

For the full KPI report (CAC, efficiency, attainment, period deltas), use `marketing-report`. For whether open pipeline covers the target, use `pipeline-and-forecast`.

## Before you start

1. **Read the brand/product context first.** If `.agents/product-marketing.md` or `.agents/aaj-brand.md` exists, read it for the funnel definitions (what counts as an MQL or SQL). If not, ask.
2. **Pick the funnel and get this period's counts** for at least three consecutive stages:
   - B2B, the default, using the marketing-report names: `sessions`, `leads`, `mqls`, `sqls`, `opps`, `wins`.
   - Ecommerce, with `"funnel": "ecommerce"`: `sessions`, `views` (optional), `carts`, `checkouts`, `purchases`. Count sessions at each stage (sessions that viewed a product page, sessions with an add to cart, sessions that reached checkout, sessions that ended in an order), not events, so no stage is larger than the one before.
   - Subscription app, with `"funnel": "app"`: `installs`, `signups`, `activated`, `trials` (optional), `paid`. Count the people who installed in the period and how far each got. Ask the user what "activated" means in their product; the engine does not define it. Count paid within the same number of days after install in both periods.
   - An optional stage may be left out in the middle; the step then runs across it (`sessionsToCarts`, `activatedToPaid`). When the user has it, include it: it narrows the leak to a smaller step.
3. **Get a baseline. Without one, no leak can be named.** Either last period's counts for the same stages (`prior`), or a target rate per stage transition (`targets`), with where the targets come from (`targetSource`, such as "2026 plan"). Never supply industry rates as targets on the user's behalf: targets come from the user's plan or a source the user names.
4. **Check definitions did not change** between the two periods. A new MQL rule, a CRM migration, a tracking change, a new checkout or a moved paywall moves rates without anything leaking.

## Method

**Rates.** For each transition, rate now = next stage / this stage. Baseline rate = the same ratio last period, or the user's target.

**Margin.** With a revenue figure, the user can add `margin` (a fraction: 40% is 0.4), their margin on that revenue. The engine then shows profit lost beside revenue lost. In AAJ's view a store should act on profit. Never supply a margin on the user's behalf.

**Wins lost at a stage.** What the last stage would have been with that one stage at its baseline rate, holding the top-of-funnel count and every other stage at this period's rates, minus what it actually was:

```
lost_i = top count x baseline_i x (product of this period's rates at every other stage) - last stage count
       = last stage count x (baseline_i / rate_i - 1), when rate_i is above 0
```

This ranks stages by relative shortfall, not points: a 1-point drop on a 3% rate costs far more wins than a 1-point drop on a 40% rate. Revenue lost = wins lost x revenue per win, when the user gives it.

**The leak** is the stage with the most wins lost. Stages at or above baseline are holding. Each stage's figure holds the others still, so the figures do not add up to the total change; the engine says so. Against a prior period, a change in top-of-funnel volume is reported separately as volume, not ranked as a leak.

**The noise check.** Against a prior period: a pooled two-proportion z-test (NIST/SEMATECH e-Handbook of Statistical Methods, section 7.3.3). Against a target: a one-proportion z-test (section 7.2.4). A change "may be noise" when |z| is below 1.96 (95%, two-sided), or when the counts are too small for the test: fewer than 5 conversions or 5 non-conversions in either period, or, against a target, the stage count times the target or times one minus the target below 5 (NIST 7.2.4's condition). The 95% level and applying the 5-count condition to both periods are AAJ's choices. When the top-ranked leak may be noise, the engine says so and names the largest shortfall that clears the check, if there is one.

**What to do first (AAJ's view).** Fix the named leak before adding top-of-funnel volume: more volume through a stage that is below baseline buys fewer wins per unit of spend. The advice follows the noise check. When the named leak may be noise, the engine says to confirm it next period before spending on a fix, and to start with the shortfall that clears the check when there is one.

**What a point and a stage are worth.** Two more readings need no baseline and rank nothing. One more point at a step, with every other step as it is, is worth the last stage times one point over that step's rate. A point is always worth the most where the rate is lowest, which is the top of the funnel whether or not anything is wrong there, so the engine prints the relative lift a point stands for beside it and never ranks the steps by it. Each stage also gets the share of it that reached the last stage, how many of it one win takes, and, with a revenue figure, what one of it is worth at this period's rates. Never present either as where the leak is: the leak is named only against a baseline.

**The leak report.** Three more readings follow the leak.

- *Confirm a fix with a test.* For each step below baseline, the people a 50/50 A/B test needs in each version to tell this period's rate from the baseline rate, at 95% (two-sided) and 80% power, and that total against the people who reached the step this period ("94.9% of this period's 1,050 MQLs", "6.5 times this period's 120,000 sessions"). The formula is the two-proportion sample size without a continuity correction (Fleiss, Levin and Paik, *Statistical Methods for Rates and Proportions*, 3rd edition, Wiley, 2003, chapter 4), with the same inverse normal as AAJ's A/B Test Significance Calculator, so the two give the same size. The 95% and 80% are AAJ's choices. A fix that wins back only part of the shortfall needs a bigger test than the one printed. Past a trillion a version, the engine says the difference is too small for a test to confirm.
- *The fixes, in one order.* Give `fixes`, the fixes the user found with other checks (a page audit, a five-second test, the signup scorer, a hand-off check), each `{"step", "fix", "source"}` under the step it is for. The engine lists them with the steps that lost the most first, then every other step in funnel order, and within a step in the order given. A fix carries what its step lost against the baseline, not what the fix will win back: never present that figure as the fix's value. `step` is the step's key (`sessionsToLeads`, or `s1ToS2` for the user's own stages); up to 60 fixes, each a line of up to 300 characters, with a source of up to 60.
- *Did the fix work.* Give `tests`, the A/B tests the user ran, each `{"step", "fix", "control", "variant"}`: `control` is the current version and `variant` the one with the fix, each `{"visitors", "conversions"}`, and `fix` names the fix as it is written in `fixes` (leave it out for a test of the step). The engine reads each test as AAJ's A/B Test Significance Calculator reads it, so the two print the same p-value: the pooled two-proportion z-test (NIST/SEMATECH 7.3.3), two-sided at 95%, and a sample ratio check against the planned 50/50 split (a chi-square test, flagged below p = 0.0005 as Microsoft's experimentation platform does; Fabijan et al., Microsoft Research, 2020). A test is won, lost, no clear difference, not yet read, or "check the split". Two rules are AAJ's choices. It is read only once each version has the people the report sized for its step, because stopping a test early on a good p-value finds wins that are not there (Johari, Pekelis and Walsh, *Peeking at A/B Tests*, KDD 2017). And only once each version has at least 5 conversions and 5 visitors who did not convert. With no size for the step, because it is not below baseline or the difference is too small to size, the test is read at the size it has and the result says so. No clear difference at the planned size means the fix did not win back the whole shortfall, not that it did nothing. Up to 60 tests, one per fix or step.

**How figures are printed.** Two rules hold for every figure. A figure that is not zero never prints as zero, and two rates that differ never print as the same rate: each is shown with as many decimals as that takes (29.99% against 30.00%). A printed 1 takes the singular (1 more win).

## Workflow

**Step 1: Gather the counts.** This period, and the baseline period or targets. Same stage definitions, same period length.

**Step 2: Run the engine.** With no baseline it shows the rates and says plainly that no leak can be named. It still shows what a point and a stage are worth, which need no baseline and name no leak.

**Step 3: Read the leak and its noise check.** If the leak may be noise, say so and suggest confirming it next period, or acting on the firm shortfall the engine names.

**Step 4: Diagnose the stage, not the funnel.** Ask what changed at that hand-off: lead source mix, the MQL rule, response time, sales capacity, pricing, a competitor. The engine finds the stage; it does not know why. For a step on the site or in signup, run the checks for it: `website-conversion-audit` on the page, the five-second test on the first screen, and `signup-flow-optimizer` on the form or checkout.

**Step 5: Bring the fixes back.** Run the engine again with the fixes those checks found, under their steps, to put them in one order. Then read the test size for the step you fix first: if it is more than the traffic that reaches the step in a period, say the test will take longer, or that only a bigger change can be confirmed.

**Step 6: Read the test.** Once the test has run, give its counts as `tests`, under the fix it tested. Report won, lost or not yet read as the engine says. Do not call a test early: until each version has the people the report sized, the answer is "not yet read". When it says "check the split", the traffic split is not what was planned; find the cause before anyone reads the result.

## Run the tool

```
node resources/funnel-leak.js --demo
node resources/funnel-leak.js '{"period":"Q3 2026","sessions":120000,"leads":3000,"mqls":1050,"sqls":252,"opps":126,"wins":28,"revenuePerWin":18000,"prior":{"period":"Q2 2026","sessions":110000,"leads":2860,"mqls":1001,"sqls":320,"opps":150,"wins":36}}'
node resources/funnel-leak.js '{"leads":800,"mqls":300,"sqls":90,"opps":40,"wins":9,"targets":{"leadsToMqls":0.35,"mqlsToSqls":0.3,"sqlsToOpps":0.5},"targetSource":"2026 plan"}'
node resources/funnel-leak.js '{"contacts":[{"leads":"2026-07-03","mqls":"2026-07-20","sqls":null}],"dates":{"from":"2026-07-01","to":"2026-09-30"},"priorDates":{"from":"2026-04-01","to":"2026-06-30"}}'
node resources/funnel-leak.js '{"funnel":"ecommerce","period":"Oct 2026","sessions":40000,"carts":2400,"checkouts":1200,"purchases":684,"revenuePerPurchase":60,"prior":{"period":"Sep 2026","sessions":38000,"carts":2660,"checkouts":1330,"purchases":798}}'
node resources/funnel-leak.js '{"funnel":"ecommerce","sessions":40000,"views":16000,"carts":2400,"checkouts":1200,"purchases":684,"revenuePerPurchase":60,"margin":0.4,"prior":{"sessions":38000,"views":15200,"carts":2660,"checkouts":1330,"purchases":798}}'
node resources/funnel-leak.js '{"funnel":"app","installs":20000,"signups":9000,"activated":3600,"paid":288,"revenuePerPaid":40,"targets":{"activatedToPaid":0.1},"targetSource":"2026 plan"}'
node resources/funnel-leak.js '{"sqls":252,"opps":126,"wins":28,"prior":{"sqls":320,"opps":150,"wins":36},"fixes":[{"step":"oppsToWins","fix":"Build a battlecard for the rival named in most losses","source":"Win-Loss Analyzer"},{"step":"sqlsToOpps","fix":"Book discovery within two days"}]}'
node resources/funnel-leak.js '{"mqls":1050,"sqls":252,"opps":126,"wins":28,"prior":{"mqls":1001,"sqls":320,"opps":150,"wins":36},"fixes":[{"step":"mqlsToSqls","fix":"Reply to every demo request within one working hour"}],"tests":[{"step":"mqlsToSqls","fix":"Reply to every demo request within one working hour","control":{"visitors":520,"conversions":125},"variant":{"visitors":515,"conversions":170}}]}'
node resources/funnel-leak.js --help
```

Every number in these examples is invented, for the fictional Example Co.

Transition keys for `targets`, as fractions (30% is 0.3):

| Funnel | Transition keys | Revenue field |
|---|---|---|
| `b2b` (default) | `sessionsToLeads`, `leadsToMqls`, `mqlsToSqls`, `sqlsToOpps`, `oppsToWins` | `revenuePerWin` |
| `ecommerce` | `sessionsToCarts`, `cartsToCheckouts`, `checkoutsToPurchases`; with `views`: `sessionsToViews`, `viewsToCarts` | `revenuePerPurchase` |
| `app` | `installsToSignups`, `signupsToActivated`, `activatedToPaid`; with `trials`: `activatedToTrials`, `trialsToPaid` | `revenuePerPaid` |

**Your own stages.** When the funnel is none of the three, use `"funnel": "custom"` with `stages`, a list of 3 to 8 stages in order, each `{"name", "count"}` and optionally `"one"`, the name of one of them (`"customer"`), so that a printed 1 reads right. Last period is `"prior": {"counts": [...]}` and targets are `"targets": [0.3, null, ...]`, both in stage order. The revenue field is `revenuePerOutcome`, revenue per one of the last stage. Every check and figure is the same as for the built-in funnels. Use the user's own stage names; never invent stages or rename theirs.

```
node resources/funnel-leak.js '{"funnel":"custom","stages":[{"name":"Visitors","count":40000},{"name":"Demo requests","count":600,"one":"demo request"},{"name":"Customers","count":30,"one":"customer"}],"prior":{"counts":[38000,570,36]},"revenuePerOutcome":24000}'
```

Any funnel also takes `margin`, a fraction, with its revenue field, and `currency`, as text (`"$"`, `"EUR"`). A currency written in letters is printed with a space before the figure.

Limits: a stage count is a whole number up to 1,000,000,000,000, and the revenue field goes up to 1,000,000,000. A label (`period`, `targetSource`) is one line of text; line breaks in it become spaces.

A stage or revenue field from another funnel is rejected, with a hint naming the funnel it belongs to.

**Counts from CRM contacts (B2B only).** When the numbers come from a CRM, do not count them yourself. Give `contacts` (one object per contact, with the date it entered each stage: `leads`, `mqls`, `sqls`, `opps`, `wins`), `dates` and, for a prior-period baseline, `priorDates`. The engine counts each period as a cohort: a contact belongs to a period if its first stage date falls in it, and counts for a stage if it entered that stage or a later one by the period's last day. Sessions are not in a CRM; add `sessions` and `priorSessions` if you have them. `revenuePerWin`, `margin`, `currency` and `targets` work as they do with stage counts.

A date is `YYYY-MM-DD`, an ISO date-time, or epoch milliseconds. A number too small or too large to be epoch milliseconds (epoch seconds, a date written as `20260703`, microseconds) is rejected with a hint, not read as a wrong date. The engine reports how many contacts fell in each period and how many fell in neither, and it stops when a period has no contacts in it.

`run(config)` returns each transition with its rate, baseline rate, change in points and relative terms, status (leaking, holding, no baseline), wins and revenue lost, rank and noise check, and what one more point there is worth (`point`); each stage with the share that reached the last stage, how many of it one win takes and what one of it is worth; the leak, and the firmest leak when the top one may be noise; top-of-funnel volume against the prior period; the verdict; notes; and AAJ's view, labelled. Each step below baseline also carries `confirm`: the people per version, the total and its share of the step's people this period. `fixes` holds the fixes given, in order, each with its step's status, what the step lost, the step's rank and the number of its test. `tests` holds the tests read, in the same order, each with both versions' counts and rates, the change, the z and p, the planned size and whether each version reached it, the sample ratio check, the status (`won`, `lost`, `no-difference`, `running`, `too-few`, `split-mismatch`), a short label and the sentence that says it. It rejects unknown fields, non-numbers, counts that are not whole numbers or are past the limit, gaps between stages, a stage larger than the one before it, both baselines at once, a currency that is not text or has a digit in it, and rates written as whole percentages.

## Reference

The free browser version is at https://aajconsult.com/tools/funnel-leak-finder and runs the same engine. It also links each stage to AAJ material on fixing it, and its leak report gathers the fixes sent back from the Website Conversion Audit, the Five-Second Message Test and the Signup Flow Friction Scorer.

## Present the result

1. **The verdict line**: the leak, its rate against the baseline, and the wins (and revenue) it cost; or "no leak" or "no baseline".
2. **The table**: each transition's rate, baseline, change, wins lost and noise check.
3. **The notes**: volume change, stages without a target, the figures-do-not-add note.
4. **The leak report**: the test size for each short step, the fixes in order when the user gave any, and each test's result when the user gave its counts.
5. **AAJ's view**, labelled as such.

**Show where it came from.** Open your answer with "AAJ `funnel-leak-finder` engine result:" and print the engine's output block exactly as it returned it, then add the line `Method: https://skills.aajconsult.com/skills/funnel-leak-finder`. Say the numbers come from the AAJ engine, not from the model. Put your interpretation under that block. Do not retype the figures from memory. If you could not run the engine, say so and label any numbers as your own estimate, not an AAJ result.

## Guardrails & common mistakes

- **Never name a leak from the biggest drop-off.** Without a baseline, say no leak can be named.
- **Never invent target rates.** No "typical MQL to SQL rate". Targets come from the user's plan or a source the user names, and the engine records that source.
- **Do not act on a change that may be noise.** Say so, and wait a period or act on the firm shortfall.
- **Counts in one period are not one cohort.** Wins this quarter partly come from opportunities created last quarter; with a long sales cycle, compare lagged stages or longer periods.
- **Sessions are not people.** The z-test treats each count as an independent trial; for sessions to leads, or sessions to add to cart, that overstates certainty when people visit many times.
- **Ecommerce counts are sessions, not events.** One session can add to cart five times. Count the sessions that did it at least once, or a later stage can come out larger than the one before and the engine will refuse it.
- **Never invent a consumer benchmark either.** No "typical add-to-cart rate" or "typical trial conversion". The baseline is the user's own last period or their own target.
- **Do not add the stage figures up.** Each holds the other stages still.
- **A fix's step loss is not the fix's value.** The fix list orders work by what each step lost; what a fix wins back is known only once a test reads it.
- **Never read a test before its planned size.** "Not yet read" is the answer until each version has the people the report sized. And a result with a split mismatch is not a result.

## Related AAJ resources

- The free tool: https://aajconsult.com/tools/funnel-leak-finder
- The monthly marketing KPI report: https://aajconsult.com/tools/marketing-kpi-report
- Pipeline coverage and forecast: https://aajconsult.com/tools/pipeline-forecast-calculator

## Related skills

- `marketing-report`: the full KPI report these counts come from
- `pipeline-and-forecast`: whether open pipeline covers the target
- `ab-test-significance`: testing the fix once you change the leaking stage, with the size the leak report gives
- `signup-flow-optimizer`: when the leak is in a signup, trial or checkout flow
- `lead-handoff-sla`: when the leak is between MQL and SQL, at the hand-off to sales
- `website-conversion-audit`: when the leak is between sessions and leads, or sessions and add to cart

## Credits

Written by AAJ (aajconsult.com). MIT licensed. The noise check follows the NIST/SEMATECH e-Handbook of Statistical Methods, sections 7.2.4 (one proportion against a requirement) and 7.3.3 (two proportions). The test size follows Fleiss, Levin and Paik, *Statistical Methods for Rates and Proportions*, 3rd edition (Wiley, 2003), chapter 4; the 95% and 80% are AAJ's choices. A test is read with the pooled z-test of NIST/SEMATECH 7.3.3 and the sample ratio check of Fabijan et al., *Diagnosing Sample Ratio Mismatch in A/B Testing* (Microsoft Research, 2020); reading only at the planned size follows Johari, Pekelis and Walsh, *Peeking at A/B Tests* (KDD 2017).
