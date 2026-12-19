---
name: pricing-margin-lab
description: >-
  Use when the user wants to set or check the price of an AI product against
  both what buyers will pay and what the product costs to serve. Also use when
  the user mentions the price floor and ceiling, a pricing room or window,
  "is our price inside what buyers accept and above our AI cost", "can we
  afford to charge what buyers will pay", the margin at a candidate price, or
  joining a pricing survey with an inference cost model. Puts the range buyers
  accept, the break-even and target prices and the price at a usage spike on one
  line, finds the room where they overlap, reads every price in play, and names
  the first thing to fix.
license: MIT
metadata:
  search_description: "Join what buyers will pay with what an AI product costs to serve: the pricing room, the margin at each price, and the first thing to fix."
  publisher: AAJ
  slug: pricing-margin-lab
  category: Strategy & Positioning
  phase: Design
  difficulty: Intermediate
  card: >-
    Puts buyers' price range and your AI cost floor on one line, finds the room
    between them, and says the first thing to fix.
  version: 1.0.0
  topic: pricing-monetization
  agents: [Claude Code, Cursor, OpenAI Codex, Windsurf, Cline]
  inputs: Your price today or the one you propose and up to six other prices; the range buyers accept, from a survey (with its 90% intervals, the optimal and indifference prices and the best ladder price, if you have them) or typed in as an estimate; and the cost to serve one unit at normal usage and at a usage spike, with the usage billed, the fee share and your target margin
  outputs: The break-even, target and spike break-even prices; the room where buyers' range and your target overlap, and the part of it that is safe at the spike; where your price sits and its all-in margin at normal and spike usage; a table of every price in play; the cost ceiling at the top of the range; a verdict, labelled as AAJ's view; the first thing to fix and what comes after it
  related_aaj:
    - https://aajconsult.com/tools/pricing-margin-lab
    - https://aajconsult.com/tools/price-sensitivity-analyzer
    - https://aajconsult.com/tools/ai-inference-cost-modeler
  related: [willingness-to-pay, ai-inference-pricing, pricing-and-packaging, pricing-page-teardown]
  tags: [pricing, ai-pricing, gross-margin, willingness-to-pay, unit-economics, price-floor, pricing-decision]
---

# Pricing and AI Margin Lab

A price has a ceiling and a floor. Buyers set the ceiling: the range of prices they accept. The cost to serve sets the floor: the price that breaks even and the price that meets your target margin. For an AI product the floor moves with usage, so it has a second line where usage spikes.

This skill puts both on one line. Where the range and the target overlap is the room. The engine says whether there is room, where your price sits, what each price in play earns, and the first thing to fix.

## When to use

The founder has a pricing survey and a cost model, or is about to run them, and asks what to charge, whether today's price works, or whether a price buyers accept can pay for the AI. Also use it when one side is a guess: the engine reads a typed-in range as an estimate and says so.

To read the survey itself, use `willingness-to-pay`. To work out the cost to serve, use `ai-inference-pricing`. For the tiers and the value metric, use `pricing-and-packaging`.

## Before you start

1. **Read the brand/product context first.** If `.agents/product-marketing.md` or `.agents/aaj-brand.md` exists, read it for the product, the buyer and today's price. If not, ask.
2. **Get the buyers' side.** Run `willingness-to-pay` on the survey. Take the bottom and top of the acceptable range, their 90% intervals, the optimal and indifference price points, and the price that earns the most on the ladder with the prices in play. If there is no survey, ask the founder for their best guess of the range and mark it as an estimate.
3. **Get the cost side.** Run `ai-inference-pricing` on the product. Its result has a `perUnit` block: the cost to serve one seat (or one account) at normal usage and at the spike, the usage billed, the fee share and the target margin. Copy those figures.
4. **Check the unit.** The survey, the price and the cost must all be for the same thing: one seat a month, or one account a month, in one currency. A survey per seat and a cost per account give a room that means nothing.

## Method

For one unit at a price p, with usage billed o, cost to serve c and fee share q:

```
all-in             = (p + o) x (1 - q) - c
margin             = all-in / (p + o)
break-even price   = c / (1 - q) - o
target price       = c / (1 - q - target) - o
spike break-even   = the break-even price with the spike's cost to serve and usage billed
cost ceiling       = (top of range + o) x (1 - q - target)
```

The `ai-inference-pricing` engine returns the same break-even and target prices for the same plan. The room runs from the higher of the bottom of buyers' range and the target price, up to the top of the range. When the target price sits above the top of the range, there is no room. The cost ceiling is the most one unit can cost to serve and still meet the target at the top of the range.

**The verdict (AAJ's view).** `In the room`: your price sits in the room, still makes money at the spike, the range was measured, and the target price is clear of the 90% interval on the top of the range. `Room, with checks`: there is room, but one of those does not hold. `No room yet`: no price buyers accept meets the target.

**The first thing to fix.** The fixes come in a fixed order, AAJ's choice: the cost to serve before the price, the price before the spike, the spike before how buyers see the price, and measurement last. The first that applies is the first thing to fix. Each fix that belongs to another engine names it.

**What it leaves out, on purpose.** It does not run the survey or the cost model: it reads their results. It holds usage as it is, though a new price can change how much people use. It cannot choose the value metric, the tiers, or which price in the room earns the most.

**Sources.** P. van Westendorp, "NSS Price Sensitivity Meter (PSM): A new approach to study consumer perception of prices", ESOMAR Congress, 1976. A. Gabor and C. W. J. Granger, "Price as an Indicator of Quality: Report on an Enquiry", Economica, 1966.

## Workflow

1. **Run `willingness-to-pay`** on the survey, or agree an estimate of the range with the founder.
2. **Run `ai-inference-pricing`** on the product and take its `perUnit` block.
3. **Run this engine** with the price today, any candidate prices, and both sides.
4. **Read the verdict and the first thing to fix.** If there is no room, the price cannot fix it: the cost to serve or the target has to move.
5. **Read the table of prices in play** for the candidates and the points from the survey.
6. **Take the result to the pricing decision.** The room is a boundary. Which price inside it earns the most is a question for the ladder in `willingness-to-pay` and the tiers in `pricing-and-packaging`.

## Run the tool

```
node resources/pricing-margin-lab.js --demo
node resources/pricing-margin-lab.js '{"price":49,"buyers":{"source":"survey","low":35.63,"high":81.47},"cost":{"costToServe":5.91,"feeShare":0.07,"targetMargin":0.7}}'
node resources/pricing-margin-lab.js '{"price":29,"candidates":[39,49],"buyers":{"source":"estimate","low":30,"high":60},"cost":{"costToServe":12,"feeShare":0.05,"targetMargin":0.75,"spike":{"multiplier":3,"costToServe":30}}}'
node resources/pricing-margin-lab.js --json --demo
node resources/pricing-margin-lab.js --help
```

The demo is Example Co., a fictional company. Its buyers' figures are the `willingness-to-pay` demo result and its costs are the `ai-inference-pricing` demo, one seat at a time. An unknown field, a range whose bottom is not below its top, a candidate given twice or a fee share of 100% stops the run and names the field. `buyers.source` is required, so a guessed range is never read as a measured one.

`run(config)` returns `floors` (break-even, target and spike break-even prices), `room` (and the part safe at the spike), `yours` (where your price sits), `rows` (every price in play, lowest first), `ceiling`, the verdict labelled as AAJ's view, `fixes` with `first`, `findings`, `lines` and `notes`. `render(result)` turns it into the printout. Limits: prices from 0.001 to 1,000,000,000, up to six candidates, a spike from 1x to 100x.

## Reference

The free browser version is at https://aajconsult.com/tools/pricing-margin-lab and runs the same engine. It takes the range from the Price Sensitivity Analyzer and the cost from the AI Inference Cost Modeler with one click each, draws the price line and prints a one-page summary.

## Present the result

1. **The verdict**, labelled as AAJ's view.
2. **The first thing to fix**, in the engine's words.
3. **The room**, the cost floor and where the price sits, with its margin at normal and spike usage.
4. **The table of prices in play**, when there are candidates.
5. **The checks and notes**, in the engine's words.

**Show where it came from.** Open your answer with "AAJ `pricing-margin-lab` engine result:" and print the engine's output block exactly as it returned it, then add the line `Method: https://skills.aajconsult.com/skills/pricing-margin-lab`. Say the numbers come from the AAJ engine, not from the model. Put your own reading after the block, and label it as yours.

## Guardrails & common mistakes

- **Do not type in a range and call it a survey.** Set `source` to `estimate`, and the verdict says so.
- **Do not mix units or periods.** A survey per seat a month and a cost per account a month give a room that means nothing.
- **No room is a cost problem, not a pricing one.** When the target price sits above what buyers accept, a higher price loses buyers. Cut the cost to serve, bill for usage, or lower the target.
- **The room is not a recommendation.** It says which prices work for buyers and for margin, not which one earns the most.
- **Usage is held as it is.** A price change can change how much people use. Re-run the cost model after a change.
- **Do not round the cost to serve before you pass it.** Small costs move the break-even price.

## Related AAJ resources

- The free tool: https://aajconsult.com/tools/pricing-margin-lab
- Read a pricing survey: https://aajconsult.com/tools/price-sensitivity-analyzer
- Model the cost to serve: https://aajconsult.com/tools/ai-inference-cost-modeler
