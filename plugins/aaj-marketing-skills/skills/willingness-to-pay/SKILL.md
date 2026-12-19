---
name: willingness-to-pay
description: >-
  Use when the user has, or is about to run, a pricing survey and wants to know
  what buyers will pay. Also use when the user mentions willingness to pay,
  price sensitivity, Van Westendorp, the price sensitivity meter, Gabor-Granger,
  a price ladder, a demand curve, price elasticity, the acceptable price range,
  "what should we charge", or "is our price too high". Reads Van Westendorp's
  four questions into the range of prices buyers accept, and a Gabor-Granger
  price ladder into the share who would buy at each price and the price that
  earns the most revenue or profit. Every result carries a 90% interval, and
  the two surveys are set against each other when both are given.
license: MIT
metadata:
  search_description: "Read a pricing survey: the price range buyers accept (Van Westendorp) and the price that earns the most (Gabor-Granger), each with a 90% interval."
  publisher: AAJ
  slug: willingness-to-pay
  category: Strategy & Positioning
  phase: Diagnose
  difficulty: Intermediate
  card: >-
    Reads a pricing survey into the range buyers accept and the price that
    earns the most, each with an interval that shows how sure you can be.
  version: 1.0.0
  topic: pricing-monetization
  agents: [Claude Code, Cursor, OpenAI Codex, Windsurf, Cline]
  inputs: Van Westendorp answers (four prices per respondent, as rows or as pasted text), or a Gabor-Granger price ladder with each respondent's highest accepted price or the count who would buy at each price, or both; optionally the product, the unit one price buys, the currency, today's price and the cost to serve one unit
  outputs: The acceptable price range and Van Westendorp's four points, each with a 90% interval; the answers left out and why; the share who would buy at each ladder price with a 90% interval, revenue and profit per 100 asked, elasticity between prices, and the price that earns the most with how often it wins across resamples; where today's price sits; whether the best ladder price falls inside the acceptable range; a verdict, labelled as AAJ's view
  related_aaj:
    - https://aajconsult.com/tools/price-sensitivity-analyzer
    - https://aajconsult.com/tools/pricing-arpu-modeler
    - https://aajconsult.com/tools/survey-studio
  related: [pricing-margin-lab, pricing-and-packaging, ai-inference-pricing, pricing-page-teardown, customer-survey-design]
  tags: [pricing, willingness-to-pay, price-sensitivity, van-westendorp, gabor-granger, survey, demand-curve]
---

# Willingness to Pay

A price has a ceiling that buyers set. This skill reads a pricing survey to find it, two ways. Van Westendorp's four questions give the range of prices buyers accept. A Gabor-Granger price ladder gives the share who say they would buy at each price, and the price that earns the most.

Every result carries a 90% interval. A thin sample shows up as a wide interval, not as a confident price. When both surveys are given, the engine says whether the price that earns the most is one buyers call acceptable.

## When to use

The founder has survey answers and asks what to charge, whether today's price is too high or too low, or how far a price can rise. Also use it before a survey goes out, to get the questions and the answer format right.

For the tiers, the value metric and what a price change does to revenue, use `pricing-and-packaging`. For whether a price covers the cost of an AI product, use `ai-inference-pricing`, and to set the range against that cost on one line, use `pricing-margin-lab`. To write the survey itself, use `customer-survey-design`.

## Before you start

1. **Read the brand/product context first.** If `.agents/product-marketing.md` or `.agents/aaj-brand.md` exists, read it for the product, the buyer and today's price. If not, ask.
2. **Ask buyers.** In B2B that is the person who signs. Answers from people who do not hold the budget describe a different product.
3. **Describe the product the same way to every respondent**, before the first price question, and name the unit: one seat a month, one account a month, one task.
4. **For Van Westendorp, ask all four questions** as open number fields, in this order:
   - At what price would you consider the product to be so expensive that you would not consider buying it? (too expensive)
   - At what price would you consider the product to be priced so low that you would feel the quality couldn't be very good? (too cheap)
   - At what price would you consider the product starting to get expensive, so that it is not out of the question, but you would have to give some thought to buying it? (getting expensive)
   - At what price would you consider the product to be a bargain: a great buy for the money? (bargain)
5. **For Gabor-Granger, set a ladder of 5 to 7 prices** that reaches below and above the price you expect. Ask each respondent whether they would buy at one price. After a yes, ask the next price up. After a no, ask the next one down. Record the highest price they accepted, or 0 if they accepted none. If you ask on a scale instead of yes or no, decide which answers count as a yes before the survey goes out.
6. **Keep one currency and one unit** across both surveys and today's price.

## Method

**Van Westendorp.** Four cumulative curves are drawn over the prices respondents gave, and the engine reads the four prices where they cross.

```
Too cheap       share whose too-cheap price is at or above p        falls as p rises
Not cheap       1 - share whose bargain price is at or above p      rises
Not expensive   1 - share whose expensive price is at or below p    falls
Too expensive   share whose too-expensive price is at or below p    rises

Point of marginal cheapness       Too cheap x Not cheap             bottom of the range
Optimal price point               Too cheap x Too expensive
Indifference price point          Not cheap x Not expensive
Point of marginal expensiveness   Too expensive x Not expensive     top of the range
```

The acceptable range runs from the point of marginal cheapness to the point of marginal expensiveness. Survey platforms draw these curves in slightly different ways. The engine uses this common convention, states it and applies it the same way every time. A respondent whose four prices are out of order, or zero, misread a question: the row is left out and counted, with its place and the reason. So is a row with a price under 0.001, the smallest the engine reads.

**Gabor-Granger.** A respondent who accepts a price is taken to accept every lower one.

```
Would buy at p          share whose highest accepted price is at or above p
Revenue per 100 asked   p x share x 100
Profit per 100 asked    (p - unit cost) x share x 100
Elasticity to the next price
                        change in the share over its midpoint, divided by
                        change in the price over its midpoint
```

The price that earns the most is the ladder price with the highest revenue, or the highest profit when a unit cost is given. On a tie the lower price wins, because it earns the same from more buyers. An elasticity below -1 means the next step up loses more buyers than the higher price brings in.

**Intervals.** Each Van Westendorp point gets the 5th to 95th percentile of that point over 500 resamples of the respondents, drawn from a fixed seed, so the same answers always give the same interval. Each Gabor-Granger share gets a 90% Wilson score interval. For the best ladder price, the engine prints the share of 500 resamples in which each price earned the most.

**The two together.** When both surveys are given, the engine says whether the price that earns the most sits inside, below or above the acceptable range. That holds only if both surveys described the same product at the same unit.

**Tool rules (AAJ's choices, not benchmarks).**

- **10 answers:** fewer usable answers than this and the engine does not run.
- **25%:** a Van Westendorp interval wider than a quarter of its point is called wide.
- **90%:** a ladder price is called settled when it earns the most in at least 90% of resamples. Otherwise the result names the prices in play.

**The verdict (AAJ's view).** `Usable` means a range was found, the best ladder price is settled and nothing needs a caution. `Usable, with cautions` means a wide interval, a best price that is not settled, a ladder that stopped at its best price, today's price outside the range, or a best price outside the range. `Not usable yet` means no range, no buyer at any ladder price, or no ladder price above the unit cost.

**What it leaves out, on purpose.** It does not field the survey or supply respondents. It does not run conjoint analysis, which prices features against each other and needs a designed survey and a statistical model. It cannot choose the value metric or the tiers.

**Sources.** P. van Westendorp, "NSS Price Sensitivity Meter (PSM): A new approach to study consumer perception of prices", ESOMAR Congress, 1976. A. Gabor and C. W. J. Granger, "Price as an Indicator of Quality: Report on an Enquiry", Economica, 1966. E. B. Wilson, "Probable inference, the law of succession, and statistical inference", Journal of the American Statistical Association 22, 1927. B. Efron, "Bootstrap methods: another look at the jackknife", The Annals of Statistics 7, 1979.

## Workflow

1. **Check who answered** and what they were shown. Leave out respondents who are not buyers.
2. **Shape the answers.** Van Westendorp: one row of four prices per respondent. Gabor-Granger: the ladder, and each respondent's highest accepted price or the count who would buy at each price.
3. **Run the engine**, with today's price and the unit cost if you have them.
4. **Read the range and its intervals first**, then the ladder table.
5. **Read the cautions.** A wide interval or a price that is not settled is a reason to ask more buyers, not a reason to pick the midpoint.
6. **Take the result to the pricing decision.** The range is a boundary and the best ladder price is a candidate. Model the tiers in `pricing-and-packaging` and check the margin in `ai-inference-pricing` before a price goes live.

## Run the tool

```
node resources/willingness-to-pay.js --demo
node resources/willingness-to-pay.js '{"product":"Example Co. Team plan","unit":"seat a month","currentPrice":49,"vanWestendorp":{"csv":"too_cheap,bargain,getting_expensive,too_expensive\n20,35,60,90\n15,30,50,80\n25,40,70,100\n20,40,60,85\n10,25,45,70\n30,45,75,110\n20,30,55,80\n15,35,60,95\n25,45,65,90\n20,35,50,75\n30,50,80,120\n15,25,40,60\n40,30,60,90"}}'
node resources/willingness-to-pay.js '{"gaborGranger":{"prices":[10,20,30],"buyers":[80,50,20],"asked":100},"unitCost":8}'
node resources/willingness-to-pay.js '{"gaborGranger":{"prices":[29,49,79],"highestAccepted":[49,29,0,79,49,49,29,79,0,49,29,49]},"currentPrice":39}'
node resources/willingness-to-pay.js --json --demo
node resources/willingness-to-pay.js --help
```

The demo is Example Co., a fictional company with invented answers. An unknown field, a row without four prices, a highest accepted price that is not on the ladder, or more buyers at a higher price than at a lower one stops the run and names the field. A line of pasted text that cannot be read stops it too: the browser tool lists what it skipped, and this engine refuses it.

`run(config)` returns `vanWestendorp` (the four points, their intervals, the range, the rows left out, where today's price sits and the findings), `gaborGranger` (a row per ladder price, the best price for revenue and for profit, and the findings), `together`, and the verdict labelled as AAJ's view. `render(result)` turns it into the printout. Limits: 5,000 Van Westendorp rows, 20 ladder prices, 20,000 respondents asked, and prices from 0.001 up. For a smaller price, use a larger unit, such as 1,000 tasks.

## Reference

The free browser version is at https://aajconsult.com/tools/price-sensitivity-analyzer and runs the same engine. It also reads a survey export as a file and draws the curves.

## Present the result

1. **The verdict**, labelled as AAJ's view.
2. **The acceptable range**, with the interval on each end, and how many answers were used and left out.
3. **The ladder table** and the price that earns the most, with how often it won across resamples.
4. **Where today's price sits**, and whether the best ladder price is inside the range.
5. **The cautions and the limits**, in the engine's words.

**Show where it came from.** Open your answer with "AAJ `willingness-to-pay` engine result:" and print the engine's output block exactly as it returned it, then add the line `Method: https://skills.aajconsult.com/skills/willingness-to-pay`. Say the numbers come from the AAJ engine, not from the model. Put your own reading after the block, and label it as yours.

## Guardrails & common mistakes

- **A range is an input, not a price.** The method measures how people perceive a price. What you charge per, and how you package it, is a separate decision.
- **Stated intent is not sales.** Read the shape of the demand curve and where it peaks. Do not multiply the share who would buy by your market.
- **Do not pick the midpoint of a wide interval.** Ask more buyers.
- **Do not mix units.** A range for one seat a month cannot be set against a ladder for one account a month.
- **Do not fill in missing answers.** Leave the respondent out.
- **A ladder that peaks at its top price has not found the peak.** Ask higher prices before treating it as the best.
- **Do not present a monadic test as a ladder.** If each price went to a different group, the counts can rise with price, and this engine refuses them.

## Related AAJ resources

- The free tool: https://aajconsult.com/tools/price-sensitivity-analyzer
- Tiers, pricing models and a price increase: https://aajconsult.com/tools/pricing-arpu-modeler
- Build and send the survey: https://aajconsult.com/tools/survey-studio
