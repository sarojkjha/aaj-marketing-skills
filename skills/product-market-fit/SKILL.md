---
name: product-market-fit
description: >-
  Use when the user wants to know whether their product has product-market
  fit, or to read a product-market fit survey. Also use when the user mentions
  the Sean Ellis test, the 40% rule, "very disappointed", a PMF score, the
  Superhuman survey, "do we have product-market fit", or "how would you feel
  if you could no longer use the product". Reads the raw answers from any
  survey export, or the counts, and gives the share who would be very
  disappointed with its range, read against Sean Ellis's 40% line, with a
  warning when there are too few answers and the number of answers that
  would settle a reading on the line. Cuts the score by segment (role, plan,
  company size or any column) and names the segments that stand clearly
  above or below the rest.
license: MIT
metadata:
  search_description: "Read a product-market fit survey: the share who would be very disappointed, with its range, against Sean Ellis's 40% line."
  publisher: AAJ
  slug: product-market-fit
  category: Research & Personas
  phase: Diagnose
  difficulty: Starter
  card: >-
    Reads a product-market fit survey and says whether the very disappointed
    share clears Sean Ellis's 40% line, with its range.
  version: 1.1.0
  topic: audience-research
  secondary_topics: [strategy-positioning]
  agents: [Claude Code, Cursor, OpenAI Codex, Windsurf, Cline]
  inputs: The answers to "How would you feel if you could no longer use the product?", one row per person from any survey export (with an optional column for recent use, up to five segment columns and a map for your own wording), or the counts of very, somewhat and not disappointed; and the confidence level.
  outputs: The share who would be very disappointed with its Wilson range, the shares for somewhat and not disappointed, who was left out and why, a reading against Sean Ellis's 40% line (above, around, below, or too few answers to read), and how many answers would settle a reading that sits on the line. By segment, each segment's share and range, whether it stands clearly above or below the rest, and the strongest segment.
  related_aaj:
    - https://aajconsult.com/tools/product-market-fit-scorer
    - https://aajconsult.com/tools/survey-studio
    - https://aajconsult.com/tools/beachhead-segment-scorer
  related: [customer-survey-design, beachhead-segment-selection, positioning-statement, review-mining, onboarding-activation]
  tags: [product-market-fit, pmf, sean-ellis, pmf-survey, very-disappointed, survey-analysis, startup-metrics]
---

# Product-Market Fit Score

The product-market fit survey asks one question: "How would you feel if you could no longer use the product?" Sean Ellis defines product/market fit as at least 40% of active users answering "very disappointed". Most teams read the share and stop. But a share from 60 answers has a wide range, and 37% can be fit or no fit depending on who else answers.

This skill reads the answers and says whether the range clears the line. When it cannot tell, it says how many answers would settle it. Fit often shows in one segment before it shows in the whole survey, so the skill also cuts the score by segment and names the segments that stand clearly above or below the rest.

## When to use

The founder has run, or is about to run, the Sean Ellis survey and asks whether they have product-market fit, what their score is, or whether it is good enough to start scaling. Also use it when someone quotes a PMF score without its sample size.

To design the survey and work out how many to invite, use `customer-survey-design`. To pick which segment to sell to first once fit shows somewhere, use `beachhead-segment-selection`. To write the positioning for that segment, use `positioning-statement`.

## Before you start

1. **Read the brand/product context first.** If `.agents/product-marketing.md` or `.agents/aaj-brand.md` exists, read it for the product and who uses it. If not, ask.
2. **Check who was asked.** Superhuman surveyed only users who had used the product at least twice in the last two weeks. A survey sent to every signup reads low, and one sent to fans reads high. If the export has a usage question, use it as `recentUse`.
3. **Get the raw answers, not a chart.** Export the survey as CSV from Google Forms, Typeform, SurveyMonkey, Formbricks or any other tool: one row per person, one column per question. If only the totals exist, use `counts`.
4. **Check the wording of the answers.** The engine reads "Very disappointed", "Somewhat disappointed" (or mildly, slightly, a little), "Not disappointed" and "N/A, I no longer use it". For any other wording or language, give `answers`.

## Method

```
scored      = very + somewhat + not          (people who no longer use it are left out)
fit share   = very / scored
range       = Wilson score interval on the fit share, at 90%, 95% or 99%
```

The reading, against the 40% line:

| Reading | When |
| --- | --- |
| `Too few answers to read` | fewer than 40 scored answers |
| `Above the 40% line` | the whole range is at 40% or above |
| `Below the 40% line` | the whole range is below 40% |
| `Around the 40% line` | the range crosses 40% |

For a reading around the line, the engine finds the smallest number of answers at which the range at the same share would sit wholly on one side of 40%, if the share holds.

**By segment.** Give up to five segment columns, such as role, plan or company size. For each segment the engine gives the share, its range and the same reading. A segment with fewer than 40 scored answers is "Too few answers to read". Each segment with 40 answers, when everyone else also numbers 40, is set against the rest:

```
difference  = segment share - share of everyone else scored
range       = Newcombe's hybrid score interval on the difference
z           = for k segments set against the rest in one column, the z for a two-sided
              level of (100 - confidence) / k percent (Bonferroni); for one, the usual z.
              Two segments that hold every scored answer count as one comparison
```

A range wholly above 0 is "Clearly above the rest"; wholly below 0, "Clearly below the rest"; otherwise "Not clearly different from the rest". The strongest segment is the one with 40 answers and the highest share. A blank answer in a segment column is shown as "(no answer)" and never read as a segment.

**Where the rules come from.** The 40% line is Sean Ellis's own definition of product/market fit. The floor of 40 answers follows Superhuman, which found about 40 respondents give a directionally correct result. Reading the line against the range rather than the share alone, and leaving out people who no longer use the product, are AAJ's choices. So are the segment rules: the same floor of 40 answers for a segment, the rest as the comparison, and the Bonferroni bar.

**What it leaves out, on purpose.** It does not collect answers: it reads an export. It cannot fix who was asked. It cuts by columns in the export, not by usage data from the product. The reasons people give and change over time are later steps of this skill.

**Sources.** Sean Ellis, "When Should a Startup Start Charging?", Startup Marketing Blog, September 2, 2009: https://www.startup-marketing.com/when-should-a-startup-start-charging/. First Round Review, "How Superhuman Built an Engine to Find Product/Market Fit": https://review.firstround.com/how-superhuman-built-an-engine-to-find-product-market-fit/. E. B. Wilson, "Probable Inference, the Law of Succession, and Statistical Inference", Journal of the American Statistical Association, 1927. R. G. Newcombe, "Interval Estimation for the Difference Between Independent Proportions: Comparison of Eleven Methods", Statistics in Medicine, 1998.

## Workflow

1. **Export the answers** as CSV and turn them into `columns` and `rows`, or take the counts.
2. **Name the recent-use answers** in `recentUse.keep`, if the survey asked how often people use the product.
3. **Name the segment columns** in `segments`: role, plan, company size or use case. A column with more than 50 different answers, such as an email, is refused.
4. **Run the engine.** It finds the fit column by its header or its answers. If it cannot, give `fitColumn`.
5. **Read the verdict.** "Too few answers to read" means collect more before reading the line. "Around the 40% line" means the survey cannot yet tell; the reading says how many answers would settle it.
6. **Read who was left out.** Many people who no longer use the product, or many without recent use, say more about retention than about fit.
7. **Read the segments.** A segment clearly above the rest is where fit shows first. One with too few answers is not read: merge it or collect more.
8. **Take the result to the next decision.** Fit below the line overall can still show in one segment. Pick the beachhead with `beachhead-segment-selection`, using the strongest segment's reading as evidence.

## Run the tool

```
node resources/pmf-score.js --demo
node resources/pmf-score.js '{"counts":{"very":48,"somewhat":61,"not":27,"none":6}}'
node resources/pmf-score.js '{"columns":["When","How would you feel if you could no longer use it?","Use"],"rows":[["Dec 1","Very disappointed","Daily"],["Dec 1","Not disappointed","Weekly"]],"recentUse":{"column":2,"keep":["Daily","Weekly"]}}'
node resources/pmf-score.js '{"confidence":90,"columns":["Q"],"rows":[["Muy decepcionado"],["Algo decepcionado"]],"answers":{"Muy decepcionado":"very","Algo decepcionado":"somewhat"}}'
node resources/pmf-score.js '{"columns":["Plan","How would you feel if you could no longer use it?"],"rows":[["Pro","Very disappointed"],["Free","Not disappointed"]],"segments":["Plan"]}'
node resources/pmf-score.js --json --demo
node resources/pmf-score.js --help
```

The demo is Example Co., a fictional company, with invented answers. An answer the engine does not read stops the run and names it, so nothing is guessed. An unknown field, a count that is not a whole number, or `rows` and `counts` given together also stop the run and name the field.

`run(config)` returns `counts` (very, somewhat, not, none, blank, notRecent, rows and scored), `share` with its `range`, the somewhat and not shares, the `verdict`, `settle` for a reading on the line, the `column` read and `recentUse`, `segments` (for each column: its `groups` with share, range, reading and `vsRest`, the `strongest` segment, the comparisons made and the z used), `findings`, `lines` and `notes`. `render(result)` turns it into the printout. Limits: up to 50,000 rows and 200 columns; up to 5 segment columns, each with up to 50 different answers.

## Reference

The free browser version is at https://aajconsult.com/tools/product-market-fit-scorer and runs the same engine on a pasted or uploaded CSV. Survey Studio at https://aajconsult.com/tools/survey-studio has the questions to send.

## Present the result

1. **The verdict and the share with its range**, in the engine's words.
2. **Who was left out and why.**
3. **How many answers would settle it**, when the reading is around the line or there are too few answers.
4. **The segments**, when given: the strongest segment and any that stand clearly above or below the rest, in the engine's words.
5. **The checks and notes**, in the engine's words.

**Show where it came from.** Open your answer with "AAJ `product-market-fit` engine result:" and print the engine's output block exactly as it returned it, then add the line `Method: https://skills.aajconsult.com/skills/product-market-fit`. Say the numbers come from the AAJ engine, not from the model. Put your own reading after the block, and label it as yours.

## Guardrails & common mistakes

- **Do not read the share without its range.** 37% from 140 answers can sit on either side of 40%.
- **Do not survey everyone.** Send it to people who used the product recently; signups who never started read low.
- **Do not count people who no longer use it.** They answer a different question.
- **Do not call 40% a law.** It is Sean Ellis's rule of thumb from the startups he worked with, not a guarantee.
- **Do not pivot on a low overall score alone.** Fit often shows in one segment first.
- **Do not read a small segment.** A segment of 12 answers can show 70% by chance. The engine reads a segment only from 40 answers.
- **Do not call a segment the winner on its share alone.** Say it is clearly above the rest only when the engine does.
- **Do not change the answer wording.** Ask the question and the four answers as Sean Ellis wrote them, so the result reads against his line.

## Related AAJ resources

- The free tool: https://aajconsult.com/tools/product-market-fit-scorer
- Design the survey: https://aajconsult.com/tools/survey-studio
- Pick the segment to win first: https://aajconsult.com/tools/beachhead-segment-scorer
