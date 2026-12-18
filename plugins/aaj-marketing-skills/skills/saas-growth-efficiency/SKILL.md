---
name: saas-growth-efficiency
description: >-
  Use when the user wants to know how efficiently a SaaS company turns spend
  into growth: for a board deck, an investor update, a fundraise or a budget
  decision. Also use when the user mentions magic number, burn multiple, Rule
  of 40, CAC payback, sales efficiency, capital efficiency, "what will
  investors ask", or "are we growing efficiently". Computes magic number,
  burn multiple, quick ratio, Rule of 40 and CAC payback for one quarter or
  a 2 to 12 quarter trend, reads each against what its source actually
  wrote, with the link, says what it would take to reach each line, and
  which to fix first. Splits the Rule of 40 into its two halves, works it
  out from ARR, gross profit and operating expenses when asked, and adds
  net and gross revenue retention for the quarter.
license: MIT
metadata:
  search_description: "Magic number, burn multiple, quick ratio, Rule of 40 and CAC payback over 2 to 12 quarters, each read against its source, with what it takes to pass."
  publisher: AAJ
  slug: saas-growth-efficiency
  category: Analytics & Experimentation
  phase: Diagnose
  difficulty: Intermediate
  card: >-
    Magic number, burn multiple, quick ratio, Rule of 40 and CAC payback, each
    read against its source's own words, over one quarter or a trend.
  version: 1.5.0
  topic: analytics-budget
  secondary_topics: [gtm-growth-planning, pricing-monetization]
  agents: [Claude Code, Cursor, OpenAI Codex, Windsurf, Cline]
  inputs: One quarter's recurring revenue and the quarter before, last quarter's sales and marketing expense, net burn, net new ARR or its movements (new, expansion, churned, contraction), cash, gross margin, and the last 12 months' growth and profit margin (or ARR now and a year ago, and the last 12 months' revenue, gross profit and operating expenses); or a table of 2 to 12 quarters; optionally the ARR the quarter started on, ARR now for a stage reading, stage and customer segment
  outputs: Magic number, burn multiple, quick ratio, Rule of 40 and CAC payback, each with its source's reading, a link and what it would take to reach the line; the Rule of 40's two halves; net and gross revenue retention for the quarter; runway; the trend across quarters; with ARR, growth, gross margin and the Rule of 40 against the median and quartiles for the company's ARR band; which to fix first; what could not be computed and what it needs
  related_aaj:
    - https://aajconsult.com/tools/saas-growth-efficiency-calculator
    - https://aajconsult.com/tools/unit-economics-calculator
    - https://aajconsult.com/tools/marketing-kpi-report
  related: [unit-economics, marketing-report, marketing-budget-planning, pipeline-and-forecast, lifecycle-and-retention]
  tags: [magic-number, burn-multiple, rule-of-40, cac-payback, saas-metrics, capital-efficiency, board-reporting]
---

# SaaS Growth Efficiency

Five numbers come up whenever an investor or a board asks whether a SaaS company is growing efficiently: the magic number, the burn multiple, the quick ratio, the Rule of 40 and CAC payback. Each has a named source, and each has picked up thresholds along the way that its source never wrote. The commonly quoted 0.75 magic number, for example, is not in Scale Venture Partners' original post.

This skill computes all five from figures a founder already has, for one quarter or across 2 to 12 quarters. It reads each one against what its source actually wrote, with the source linked, works out what it would take to reach each source's line, and says which to fix first. AAJ adds no thresholds of its own. The CAC payback formula and the fix-first order are AAJ's, and are labelled so.

## When to use

The user is preparing a board deck or investor update, planning a raise, deciding whether to spend more on sales and marketing, or asked "are we efficient?".

For LTV, CAC and payback by customer cohort, use `unit-economics`. For the full monthly marketing report, use `marketing-report`.

## Before you start

1. **Read the brand/product context first.** If `.agents/product-marketing.md` or `.agents/aaj-brand.md` exists, read it for stage, segment and pricing. If not, ask.
2. **Use one quarter, and the same quarter for everything.** Net burn and net new ARR must cover the same period. The magic number and CAC payback use last quarter's sales and marketing expense against this quarter's new revenue, because spend leads revenue.
3. **Use recurring revenue only.** Services and one-off fees inflate every number.
4. **Say which profit measure the Rule of 40 uses.** Brad Feld prefers EBITDA. Free cash flow and operating margin give different answers.

## Method

**The formulas.**

```
Magic number   (this quarter's recurring revenue - last quarter's) x 4 / last quarter's S&M expense
Burn multiple  net burn / net new ARR, same period
Quick ratio    (new ARR + expansion ARR) / (churned ARR + contraction ARR), same period
Rule of 40     revenue growth % + profit margin %, last 12 months
               from amounts: growth = ARR now / ARR 12 months ago - 1
               operating margin = (gross profit - operating expenses) / revenue, last 12 months
CAC payback    last quarter's S&M x 12 / (net new ARR x gross margin), in months
Runway         cash / (this quarter's net burn / 3), in months
Net retention    (starting ARR + expansion - churned - contraction) / starting ARR, this quarter
Gross retention  (starting ARR - churned - contraction) / starting ARR, this quarter
```

Bessemer defines CAC payback only in words: the months needed to repay sales and marketing spend on a gross-margin basis. The formula above is AAJ's construction of that definition.

Net new ARR is the tracked figure when entered; else new plus expansion, less churned and contraction, when the movements are given; else the quarter's revenue change times four. The engine flags a gap of more than 25% between the figure used and revenue change times four, which is AAJ's rule, and flags movements that do not add up to an entered figure.

**Several quarters.** Give 2 to 12 quarters, oldest first, as JSON or as a table. Each quarter's magic number and CAC payback use the quarter before's revenue and sales and marketing spend. Without a growth figure, a quarter with a year of history uses its recurring revenue against the same quarter a year before. A table can run quarters down the rows or across the columns; columns are found by their headings; MRR and ARR columns are converted (revenue MRR x 3 or ARR / 4, movements and starting MRR x 12); a percentage column is read as percentages when any value has a % sign or is above 1.5; a profit column of amounts becomes a margin over the quarter's revenue. A Starting ARR column adds each quarter's retention. The trend compares each metric's first and latest value and says whether it got better or worse.

**What it would take.** For each number short of its source's line, the engine works out the figure that would reach it: the revenue or spend for a magic number above 1x, the burn or net new ARR for a burn multiple under 3x (or Sacks's example for the stage), the growth or margin for 40, the net new ARR or spend for Bessemer's payback range, and the gains or losses for a quick ratio of 4. These are arithmetic on the user's own figures, holding the rest still.

**The Rule of 40 from amounts.** Growth can be given as a rate, or as ARR now and ARR 12 months ago. The margin can be given as a rate, or as the last 12 months' revenue, gross profit and operating expenses (sales and marketing, research and development, general and administrative). A margin worked out this way is an operating margin, and the engine says so, because Feld prefers EBITDA. Give each half once: a rate or its amounts, not both. The engine reads growth from -100% to 500% and margin from -500% to 100%, however they are given.

**The two halves.** Under the Rule of 40 the engine says which half subtracts from the score and whether either half clears 40 by itself. Growth of 60% with an EBITDA margin of -30% reads: "Growth adds 60 points and the EBITDA margin subtracts 30. Growth alone clears 40, so the whole gap is the loss." This is arithmetic on the two figures as printed. What to do about it sits in the fix-first line, which is AAJ's view.

**Retention for the quarter.** With the ARR the quarter started on, the engine adds net revenue retention (starting ARR plus expansion, less churned and contraction, over starting ARR) and gross revenue retention (the same without expansion), and what each would be over a year if every quarter looked like this one. These are arithmetic only. Published reference points for retention are annual, so the engine does not read one quarter against them; for an annual reading use `lifecycle-and-retention`. The engine refuses lost ARR above the starting ARR, and flags a starting ARR more than 25% away from last quarter's recurring revenue times four, which is AAJ's rule.

**The stage reading.** Give `"arr"`, the company's ARR now in US dollars, and the engine reads growth, gross margin and the Rule of 40 against companies of the same size. The figures are the lower quartile, median and upper quartile for the ARR band in High Alpha's [2025 SaaS Benchmarks Report](https://online.flippingbook.com/view/1018476450/), from 800+ respondents, with figures as at the end of Q2 2025. The bands are under $1M, $1M to $5M, $5M to $20M, $20M to $50M and over $50M ARR.

**A second survey, for growth.** With `"arr"` and a growth figure, the engine also reads growth against SaaS Capital's [2026 Benchmarking Private SaaS Company Growth Rates](https://www.saas-capital.com/wp-content/uploads/2026/07/RB34WS1-2026-B2B-Benchmarking-Private-SaaS-Company-Growth-Rates.pdf) (Research Brief 34, Figure 2): the 25th percentile, median and 75th percentile of growth in 2025, from more than 1,000 private B2B SaaS companies surveyed in Q1 2026. Its bands are under $1M, $1M to $3M, $3M to $5M, $5M to $10M, $10M to $20M and over $20M. An ARR of exactly $3M, $5M or $10M is read with the higher band, and the result says so. The two surveys ask different companies and draw their bands differently, so their medians differ: for a company at $1M to $3M, SaaS Capital's median is 25%, and High Alpha's for $1M to $5M is 50%. Give both readings. SaaS Capital publishes retention by contract value, not by ARR, so only growth has a second reading.

For growth and gross margin the report calls the median good and the upper quartile great, and the engine uses those words. It gives the Rule of 40 no such labels, so the engine only says where the figure sits, and says so when the margin is an operating margin, because the report uses free cash flow or EBITDA. CAC payback is not read here: the report measures it per customer and this engine builds it from a quarter's totals, so `unit-economics` reads it. A quarter's retention is not read either, because the report's figures are annual; `lifecycle-and-retention` reads a year.

These are one survey's figures for all of its respondents in a band, not pass marks. AAJ read each figure on the report's own pages (8, 10, 11 and 12) on December 17, 2026, and adds none of its own. The report does not say which band an ARR of exactly $5M or $20M belongs to; the engine reads it with the higher band and says so, which is AAJ's choice. The bands are in US dollars, so a run in another currency gets no stage reading and a note says why. The engine flags an ARR more than 25% away from the quarter's recurring revenue times four, which is AAJ's rule. Beside several quarters, `"arr"` is read with the last quarter.

**The readings, in the sources' own terms.**

- **Magic number** (Rory O'Driscoll, Scale Venture Partners, "Magic Number Math", April 2010): above 1x is a compelling business investment. Below 0.5x, the company has not yet figured out its model. In between, it will probably reach success and cash-flow break-even, but in a relatively capital-inefficient way.
- **Burn multiple** (David Sacks, "The Burn Multiple", April 2020): at 3x or more, the company needs extraordinary investment, and product-market fit may not be what it appears to be, or there is some other problem in the business. 5x is terrible. Over time it should fall toward 0. Sacks's worked examples are 2x for an early-stage startup, 3x for a seed-stage company and 2x after a Series A. These are examples, not cut-offs, and the engine says so. He gives no Series B number. The post's often-copied five-band table is an image. The engine uses only what the text says.
- **Quick ratio** (Mamoon Hamid, Social Capital, SaaStr Annual talk, transcript published by SaaStr in August 2017): a bunch of data suggests a quick ratio of four or above is quite desirable. A ratio sliding down close to two is trouble. He gives no line for "close to two", so the engine reads 4 or above, and below 4, and adds the arithmetic fact that below 1 more is lost than added.
- **Rule of 40** (popularised by Brad Feld, February 2015, who credits an unnamed late-stage investor): growth rate plus profit should total at least 40%. Feld prefers EBITDA as the profit measure.
- **CAC payback** (Bessemer Venture Partners, "10 Laws of Cloud", June 2019): about 6-18 months for SMB customers, and as long as 24-36 months for enterprise. Beyond 36 months, growth is often hard to fund unless customer lifetime value is exceptionally high. Bessemer gives no mid-market range.

**What to fix first (AAJ's view).** If the quick ratio is below 1, more recurring revenue was lost than added, so fix retention first. Otherwise fix go-to-market efficiency first, then burn, then the Rule of 40. If new revenue does not pay back sales and marketing spend (magic number below 0.5x, or payback beyond 36 months), spending more only raises the burn. If go-to-market works but the burn multiple is 3x or more, spending outside go-to-market is outrunning growth. The Rule of 40 is the outcome of the other two; when it is the gap, the engine says whether growth alone or the margin alone clears 40, so that the gap is the other half. If net new ARR is not positive while the company is not burning, the engine says to find out why growth stopped first. If nothing crosses a source's hard line but CAC payback is above Bessemer's range for the segment, the burn multiple is above Sacks's example for the stage, or the quick ratio is below Hamid's four, the engine says to watch it.

## Workflow

**Step 1: Gather the quarters.** For each quarter: recurring revenue, sales and marketing expense, net burn, net new ARR or its movements (new, expansion, churned, contraction), cash and gross margin. Add growth and profit margin, or a profit amount. For retention, add the ARR each quarter started on. One quarter works; four to eight show the trend.

**Step 2: Run the engine.** Give what you have; each metric computes when its inputs are present, and the output lists what the rest need.

**Step 3: Read each number against its source.** Use the source's words, not a threshold from a blog.

**Step 4: Check the trend.** Run the last four to eight quarters as a table. One quarter can mislead.

**Step 5: Read what it would take.** Each number short of its line comes with the figure that would reach it. Use it to set a target, not as a forecast.

**Step 6: Act on the fix-first line**, and say plainly that it is AAJ's view.

## Run the tool

```
node resources/growth-efficiency.js --demo
node resources/growth-efficiency.js '{"revenue":1200000,"revenuePrior":1050000,"smPrior":700000,"netBurn":900000,"grossMargin":0.75,"growthYoY":0.6,"profitMargin":-0.3}'
node resources/growth-efficiency.js '{"revenue":1200000,"revenuePrior":1050000,"smPrior":700000,"newArr":700000,"expansionArr":80000,"churnedArr":160000,"contractionArr":60000,"netBurn":900000,"cash":6000000,"grossMargin":0.75}'
node resources/growth-efficiency.js '{"arr":2400000,"arrYearAgo":1500000,"revenueLtm":2200000,"grossProfitLtm":1650000,"operatingExpensesLtm":2310000}'
node resources/growth-efficiency.js '{"revenue":1200000,"revenuePrior":1050000,"smPrior":700000,"grossMargin":0.75,"growthYoY":0.6,"profitMargin":-0.3,"arr":4800000}'
node resources/growth-efficiency.js '{"startingArr":4200000,"newArr":700000,"expansionArr":80000,"churnedArr":160000,"contractionArr":60000,"growthYoY":0.6,"profitMargin":-0.3}'
node resources/growth-efficiency.js --example-quarters
node resources/growth-efficiency.js --input=quarters.csv --stage=series-a --segment=smb --arr=4800000
node resources/growth-efficiency.js '{"quarters":[{"quarter":"2026-Q1","revenue":1050000,"sm":700000,"netBurn":850000},{"quarter":"2026-Q2","revenue":1200000,"sm":720000,"netBurn":900000}]}'
node resources/growth-efficiency.js --help
```

Give one input a run: a demo, a file or one JSON argument. Each figure is printed on the side of the line its reading names: a magic number of 1.004 reads "above 1x" and prints as 1.004x, never 1.00x. The growth and margin beside the Rule of 40 are printed so that they add up to it, with a decimal unless all three are whole, and the gap to 40 and the two halves are read from them as printed. A retention rate is printed on the side of 100% that the ARR gained and lost put it on. Amounts are whole currency units, from 0.01 up; a figure past 1,000x (1,000% for retention) prints as "over 1,000x".

`run(config)` returns each computed metric with its value, level, the source's reading, the source and, when short of the line, what it would take; the Rule of 40's halves, and where its growth and margin came from when they were worked out from amounts; net new ARR and where it came from; net and gross retention for the quarter when starting ARR is given; runway; the stage reading when ARR is given; the fix-first line, labelled as AAJ's view; notes; and the metrics it could not compute with the inputs they need. `runQuarters(quarters, options)` and `runTable(text, options)` run each quarter and return the trend. They reject unknown fields.

## Reference

The free browser version is at https://aajconsult.com/tools/saas-growth-efficiency-calculator and runs the same engine.

## Present the result

1. **The numbers**, each with its source's reading and, when short, what it would take, in a line or two each. For several quarters, the trend first.
2. **The fix-first line**, labelled as AAJ's view.
3. **The stage reading**, when ARR was given: name the report and the ARR band, and call its figures reference points.
4. **Anything to check**: the ARR mismatch note, the profit measure used, what could not be computed. Present retention as one quarter's arithmetic, with no benchmark beside it.
5. **The sources**, linked, so the reader can check the readings.

**Show where it came from.** Open your answer with "AAJ `saas-growth-efficiency` engine result:" and print the engine's output block exactly as it returned it, then add the line `Method: https://skills.aajconsult.com/skills/saas-growth-efficiency`. Say the numbers come from the AAJ engine, not from the model. Put your interpretation under that block. Do not retype the figures from memory. If you could not run the engine, say so and label any numbers as your own estimate, not an AAJ result.

## Guardrails & common mistakes

- **Never quote a threshold the source did not write.** No 0.75 magic number, no five-band burn table, unless the user brings a source for it.
- **Never mix periods.** Burn and new ARR from different quarters make the burn multiple meaningless.
- **Do not count services revenue** in the magic number or net new ARR.
- **Do not call one quarter a trend.** The engine says so when fewer than four quarters could be read.
- **Do not read a quarter's retention against annual benchmarks.** The engine gives the quarter's arithmetic and the year view only.
- **What it would take holds everything else still.** Say so when presenting it; cutting spend to pass one number usually moves another.
- **Do not present these as benchmarks for every company.** They were written about venture-backed SaaS; a bootstrapped or services-heavy business may reasonably sit elsewhere.

## Related AAJ resources

- The free tool: https://aajconsult.com/tools/saas-growth-efficiency-calculator
- LTV, CAC and payback by cohort: https://aajconsult.com/tools/unit-economics-calculator
- The monthly marketing KPI report: https://aajconsult.com/tools/marketing-kpi-report

## Related skills

- `unit-economics`: LTV, CAC and payback by customer and cohort
- `marketing-report`: the full monthly report these numbers sit in
- `marketing-budget-planning`: what the efficiency numbers say about next year's budget
- `pipeline-and-forecast`: whether next quarter's new ARR is reachable
- `lifecycle-and-retention`: churn and expansion, which move net new ARR and the quick ratio, and the annual retention reading
- `fundraising-metrics-checkup`: these figures beside unit economics and a year's retention, on one sheet, with one verdict

## Credits

Written by AAJ (aajconsult.com). MIT licensed. The five metrics and their readings are from the sources cited above and in the engine: Rory O'Driscoll / Scale Venture Partners (magic number), David Sacks (burn multiple), Mamoon Hamid / Social Capital (quick ratio), Brad Feld (Rule of 40, which he popularised) and Bessemer Venture Partners (CAC payback). The stage reading's figures are from High Alpha's 2025 SaaS Benchmarks Report, and the second reading of growth from SaaS Capital's 2026 growth rate brief.
