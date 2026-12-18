---
name: fundraising-metrics-checkup
description: >-
  Use when a SaaS founder is preparing to raise money, or to update a board,
  and wants one read of the numbers an investor will ask about. Also use when
  the user mentions fundraising metrics, investor metrics, "are my numbers
  good enough to raise", due diligence numbers, benchmarks for my stage, or
  "what will investors ask about my metrics". Takes one sheet of numbers and
  works out nine figures (growth, Rule of 40, magic number, burn multiple,
  gross margin, NRR, GRR, LTV:CAC and CAC payback) with the same formulas as
  the AAJ engines that own them. Reads each against its named source and
  against the company's ARR band, then gives one verdict and what to fix first.
license: MIT
metadata:
  search_description: "One sheet of numbers, nine fundraising figures read against named sources and your ARR band, one verdict and what to fix first."
  publisher: AAJ
  slug: fundraising-metrics-checkup
  category: Analytics & Experimentation
  phase: Diagnose
  difficulty: Intermediate
  card: >-
    Nine fundraising figures from one sheet, each read against its source and
    your ARR band, with one verdict and what to fix first.
  version: 1.2.0
  topic: analytics-budget
  secondary_topics: [gtm-growth-planning, retention-expansion]
  agents: [Claude Code, Cursor, OpenAI Codex, Windsurf, Cline]
  inputs: ARR now and 12 months ago (or the growth rate), gross margin, the year's expansion, contraction and churned ARR, monthly revenue per customer (or the number of customers), monthly churn, CAC, this and last quarter's recurring revenue, last quarter's sales and marketing expense, this quarter's net burn, cash, and the last 12 months' profit margin; optionally stage and customer segment; optionally a market sizing (TAM, SAM, SOM) and a cohort curve result to carry in
  outputs: Growth, Rule of 40, magic number, burn multiple, gross margin, NRR, GRR, LTV:CAC and CAC payback, each with its source's reading and its place in the company's ARR band; runway; one verdict and what to fix first, labelled as AAJ's view; the deck section each figure backs; what could not be worked out and what it needs; a carried-in market sizing with ARR as a share of SAM, and a carried-in cohort retention level, both outside the verdict
  related_aaj:
    - https://aajconsult.com/tools/fundraising-metrics-checkup
    - https://aajconsult.com/tools/unit-economics-calculator
    - https://aajconsult.com/tools/saas-growth-efficiency-calculator
    - https://aajconsult.com/tools/churn-nrr-calculator
  related: [unit-economics, saas-growth-efficiency, lifecycle-and-retention, gtm-plan-for-investors, market-sizing, cohort-retention-curves]
  tags: [fundraising, investor-metrics, saas-metrics, benchmarks, rule-of-40, burn-multiple, nrr, ltv-cac, due-diligence]
---

# Fundraising Metrics Checkup

A founder who is about to raise gets asked about the same handful of numbers. AAJ has an engine for each group of them, and each engine wants its own inputs in its own units. This skill takes one sheet, works out nine figures with the same formulas those engines use, and reads the whole set at once.

Each figure gets two readings. The first is what its named source wrote, with the same lines the owning engine uses. The second is where the figure sits among companies of the same size: the lower quartile, median and upper quartile for the company's ARR band in High Alpha's [2025 SaaS Benchmarks Report](https://online.flippingbook.com/view/1018476450/), from 800+ respondents, with figures as at the end of Q2 2025. AAJ adds no figure of its own. The verdict, what to fix first and which deck section a figure backs are AAJ's view, and the engine labels them so.

Growth has a third reading, from a second survey: SaaS Capital's [2026 Benchmarking Private SaaS Company Growth Rates](https://www.saas-capital.com/wp-content/uploads/2026/07/RB34WS1-2026-B2B-Benchmarking-Private-SaaS-Company-Growth-Rates.pdf) (Research Brief 34, Figure 2), with the 25th percentile, median and 75th percentile of growth in 2025 for six ARR bands, from more than 1,000 private B2B SaaS companies. The two surveys ask different companies and draw their bands differently, so their figures differ, and the result says so. The verdict reads growth against High Alpha's band only. The second reading is shown beside it. SaaS Capital publishes retention by contract value, not by ARR, so no other figure has a second survey.

## When to use

The founder is preparing a raise, a board meeting or an investor update and asks whether the numbers hold up, what an investor will question, or how the company compares with others of its size.

For the detail behind one group of figures, use the engine that owns it: `unit-economics`, `saas-growth-efficiency` (which also reads a trend over several quarters) or `lifecycle-and-retention`. For the go-to-market story around the numbers, use `gtm-plan-for-investors`.

## Before you start

1. **Read the brand/product context first.** If `.agents/product-marketing.md` or `.agents/aaj-brand.md` exists, read it for stage, segment and pricing. If not, ask.
2. **Use US dollars.** The ARR bands are in US dollars, so every amount on the sheet is too.
3. **Write percentages as numbers.** 75 is 75% and -30 is a 30% loss. The engine refuses 0.75, because it would read it as under 1%.
4. **Keep each group on its own period.** Retention is the last 12 months, on the customers the company had a year ago. The magic number, burn multiple and runway use the latest quarter. Profit margin is the last 12 months.
5. **Give what you have.** Only ARR is required. Each figure is worked out when its inputs are there, and the result lists what the rest need.
6. **Carry in the market size and the cohort curve if you have them.** Run `market-sizing` and `cohort-retention-curves` first and pass their results on the same sheet, so the whole case sits in one view.

## Method

**The nine figures and their formulas.** Each is the formula of the AAJ engine named beside it.

```
Growth                   ARR now / ARR 12 months ago - 1                      saas-growth-efficiency
Rule of 40               growth % + profit margin %, last 12 months           saas-growth-efficiency
Magic number             (this quarter's recurring revenue - last quarter's) x 4
                         / last quarter's sales and marketing                 saas-growth-efficiency
Burn multiple            net burn / net new ARR, this quarter                 saas-growth-efficiency
Gross margin             as entered                                           unit-economics
Net revenue retention    (ARR a year ago + expansion - contraction - churned)
                         / ARR a year ago                                     lifecycle-and-retention
Gross revenue retention  (ARR a year ago - contraction - churned) / ARR a year ago
LTV:CAC                  (ARPA x gross margin / monthly churn) / CAC          unit-economics
CAC payback              CAC / (ARPA x gross margin), in months               unit-economics
Runway (arithmetic)      cash / (this quarter's net burn / 3), in months
```

Net new ARR for the quarter is the figure entered, else the quarter's revenue change times four. ARPA is the figure entered, else ARR / 12 / customers. Runway has no reading: no source used here gives a line for it.

**The readings, in the sources' own terms.**

- **LTV:CAC and CAC payback:** David Skok's 3:1 and 12 months ([SaaS Metrics 2.0](https://www.forentrepreneurs.com/saas-metrics-2/)). With a segment, payback uses Bessemer's 12, 18 or 24 months for SMB, mid-market or enterprise ([Scaling to $100 Million](https://www.bvp.com/atlas/scaling-to-100-million), 2021). Below 1:1 every customer loses money, which is arithmetic.
- **NRR and GRR:** Bessemer's [State of the Cloud 2023](https://www.bvp.com/atlas/state-of-the-cloud-2023) sets 100% NRR as good, 110% as better and 120% as best, for Series B/C enterprise software. SaaS Capital's 2026 survey puts median GRR at 91% for bootstrapped B2B SaaS between $3M and $20M ARR.
- **Magic number:** Scale Venture Partners' 2010 post: above 1x is compelling, below 0.5x the model is not figured out.
- **Burn multiple:** David Sacks's 2020 post: 3x or more needs extraordinary investment, 5x is terrible, and his worked examples are 3x at seed and 2x after a Series A.
- **Rule of 40:** Brad Feld's 2015 post: growth plus profit margin of at least 40, with EBITDA as his preferred measure.

**The ARR band.** The report prints growth, gross margin, NRR, GRR, CAC payback and the Rule of 40 by ARR band: under $1M, $1M to $5M, $5M to $20M, $20M to $50M and over $50M. It calls the median good and the upper quartile great for growth, gross margin, NRR and GRR, and the engine uses those words only there. It does not print the magic number, the burn multiple or LTV:CAC by band, so those get no band reading. An ARR of exactly $5M or $20M is read with the higher band, which is AAJ's choice, and the result says so.

**The verdict (AAJ's view).** The engine sorts each source reading into one of three: it meets its reference line, it is short of it, or it crosses a warning line.

- **Fix first:** a figure crosses a warning line. The warning lines are LTV:CAC below 1:1, a magic number below 0.5x, a burn multiple of 3x or more, and cash burned with no net new ARR.
- **Expect questions:** no warning line is crossed, but a figure is short of its reference line or sits in the lowest quarter of its ARR band.
- **Holds up:** every figure read meets its reference line, and none is in the lowest quarter of its ARR band.
- **Too few to call:** fewer than four of the nine figures could be worked out. Four is AAJ's floor.

Being under the median of a band does not change the verdict: half of all companies are. The lowest quarter does, because an investor comparing companies will see it.

**What to fix first (AAJ's view).** A crossed warning line comes before a figure that is only short. Within each, the order is unit economics, retention, go-to-market efficiency, burn, the Rule of 40, then the ARR band. The reasoning is the same as in `saas-growth-efficiency`: spending more on a go-to-market that does not pay back, or into a base that leaks, only raises the burn.

**The deck sections (AAJ's view).** Sequoia Capital's [Writing a Business Plan](https://sequoiacap.com/article/writing-a-business-plan) lists ten sections. The engine prints growth, the Rule of 40, the magic number, the burn multiple and runway under financials, and gross margin, retention, LTV:CAC and CAC payback under business model. The section names are Sequoia's; which figure backs which is AAJ's view.

**Carried in from two other engines.** The checkup can print a market sizing and a cohort curve beside the nine figures. They are not part of the verdict, and the engine works out nothing new about them except one piece of arithmetic.

- **From `market-sizing`:** pass `tam` and `sam` together, in US dollars a year, with `som` when the sizing had capacity and `marketVerdict` as that engine's verdict level (`defensible`, `unsourced` or `incomplete`). The checkup prints them under Market potential, the name of that section in Sequoia's outline, and adds ARR as a share of SAM. It repeats the sizing's own verdict in that engine's words and says whose verdict it is.
- **From `cohort-retention-curves`:** pass `cohortRetentionPct`, `cohortPeriod` and `cohortLevelsOff` together. When the curve levels off, they are the level it settles at and the period it settles from. When it has not, pass `false`, the last period the curve is read at and retention there. `cohortMeasure` is `customers` or `revenue`, and `cohortUnit` is `month`, `week` or `quarter`. The checkup prints the cohort engine's own sentence.

A cohort curve follows each cohort from its start. NRR and GRR are for the whole base over a year. The result says so, because the two are often read as the same thing.

**What it leaves out, on purpose.** Valuation, revenue multiples and dilution. They depend on the market and the deal, not on these figures, and AAJ has no sourced rule for them.

## Workflow

1. **Fill the sheet** with what the founder has, each group on its own period.
2. **Run the engine.**
3. **Read the verdict and the fix-first line**, and say both are AAJ's view.
4. **Go through each figure:** the source's reading first, then the ARR band.
5. **Close the gaps:** the result lists each figure it could not work out and the inputs it needs.
6. **Read out what was carried in**, and say it is outside the verdict.
7. **Take the detail to the owning engine** when a figure needs more than one line: a trend over quarters, a CAC ceiling, a projection.

## Run the tool

```
node resources/checkup.js --demo
node resources/checkup.js '{"arr":4800000,"arrYearAgo":3000000,"grossMarginPct":75,"expansionArr":390000,"contractionArr":90000,"churnedArr":210000,"arpaMonthly":2000,"churnMonthlyPct":1.5,"cac":15000,"segment":"smb","revenueQuarter":1200000,"revenuePriorQuarter":1050000,"smPriorQuarter":700000,"netBurnQuarter":900000,"cash":6000000,"profitMarginPct":-30,"marginBasis":"ebitda","stage":"series-a"}'
node resources/checkup.js '{"arr":900000,"growthPct":120,"grossMarginPct":72,"customers":60,"churnMonthlyPct":2,"cac":9000}'
node resources/checkup.js '{"arr":4800000,"arrYearAgo":3000000,"grossMarginPct":75,"tam":74200000,"sam":15130000,"som":403300,"marketVerdict":"unsourced","cohortRetentionPct":40,"cohortPeriod":5,"cohortLevelsOff":true}'
node resources/checkup.js --help
```

The demo is Example Co., a fictional company with invented numbers. An unknown field, a percentage typed as a fraction, a negative amount or ARR lost above the ARR a year ago stops the run and names the field. A figure is printed with the fewest decimals that keep it on the side of each line its reading names: 2.96:1 is never printed as 3:1 beside "below 3:1". A figure within a hair of a line is cut at three more decimals, not rounded: 109.9999997% prints as 109.9999%.

`run(sheet)` returns each figure with its value, the figure as printed, its level (clear, short or flag), the source's reading, the source, how it was worked out and its ARR band reading; the verdict and the fix-first line, each labelled as AAJ's view; runway; anything carried in (`carried.market` and `carried.cohort`); notes to check; and the figures it could not work out with the inputs they need. `render(result)` returns the printed checkup.

## Reference

The free browser version is at https://aajconsult.com/tools/fundraising-metrics-checkup and runs the same engine.

## Present the result

1. **The verdict and what to fix first**, each labelled as AAJ's view.
2. **The figures**, under the deck section each one backs: the number, the source's reading, then the ARR band.
3. **Anything to check**, and what could not be worked out.
4. **The sources**, linked, with the line that the ARR band figures are reference points from one survey.

**Show where it came from.** Open your answer with "AAJ `fundraising-metrics-checkup` engine result:" and print the engine's output block exactly as it returned it, then add the line `Method: https://skills.aajconsult.com/skills/fundraising-metrics-checkup`. Say the numbers come from the AAJ engine, not from the model. Put your interpretation under that block. Do not retype the figures from memory. If you could not run the engine, say so and label any numbers as your own estimate, not an AAJ result.

## Guardrails & common mistakes

- **The verdict is AAJ's view, not an investor's.** It says what the numbers will be asked about. It does not say whether a round will close.
- **The ARR band is one survey.** All respondents in a band, in US dollars, as at the end of Q2 2025. Call its figures reference points, never pass marks.
- **Do not mix periods.** A quarter's burn against a year's new ARR makes the burn multiple meaningless.
- **Do not present a plan as a result.** Every input is something that has already happened.
- **Do not add a valuation.** The engine leaves it out on purpose.
- **A figure the sheet cannot support is left out.** Do not estimate an input to fill the set.
- **Carry in only what the other engine printed.** Do not type a TAM from a report or a retention level from memory. A sizing in another currency is not carried in, because the sheet is in US dollars.

## Related AAJ resources

- The free tool: https://aajconsult.com/tools/fundraising-metrics-checkup
- LTV, CAC and the CAC ceiling: https://aajconsult.com/tools/unit-economics-calculator
- Efficiency over several quarters: https://aajconsult.com/tools/saas-growth-efficiency-calculator
- Retention with a projection: https://aajconsult.com/tools/churn-nrr-calculator

## Related skills

- `unit-economics`: LTV, CAC, payback and the CAC ceiling
- `saas-growth-efficiency`: the efficiency figures over 2 to 12 quarters, and what it would take to reach each line
- `lifecycle-and-retention`: retention with a projection and a what-if
- `gtm-plan-for-investors`: the go-to-market plan these numbers sit in
- `market-sizing`: the market potential section of the deck. Its TAM, SAM, SOM and verdict can be carried in
- `cohort-retention-curves`: whether retention levels off, cohort by cohort. Its result can be carried in

## Credits

Written by AAJ (aajconsult.com). MIT licensed. The readings are from the sources cited above and in the engine: David Skok, Bessemer Venture Partners, SaaS Capital, Rory O'Driscoll / Scale Venture Partners, David Sacks and Brad Feld. The ARR band figures are from High Alpha's 2025 SaaS Benchmarks Report, the second reading of growth from SaaS Capital's 2026 growth rate brief, and the deck sections from Sequoia Capital.
