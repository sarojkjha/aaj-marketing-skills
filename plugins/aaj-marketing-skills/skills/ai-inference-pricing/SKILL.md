---
name: ai-inference-pricing
description: >-
  Use when the user wants to check whether an AI product's price covers its
  inference cost, or to set included usage, overage and free-tier limits. Also
  use when the user mentions inference cost, token cost, LLM cost per user,
  gross margin on an AI feature, usage-based or credit pricing, model routing,
  "are our power users losing us money", or "how much free usage can we
  afford". Produces cost per task and per user, all-in margin per account at normal and spike usage,
  break-even price and usage, a verdict against the founder's own target, and
  the biggest margin levers; or the largest free-tier usage cap the founder's
  own conversion rate and margin allowance can afford. Given a list of real
  accounts, it reads margin account by account and shows which lose money,
  costing an account by task type when its tasks are given by type.
  Given other pricing models (per seat, flat, usage, hybrid with credits,
  outcome), it bills the same accounts under each and compares margin at normal
  and spike usage.
license: MIT
metadata:
  search_description: "Check whether your AI product's price covers inference cost: cost per task and user, margin at normal and spike usage, break-even price and free-tier limits."
  publisher: AAJ
  slug: ai-inference-pricing
  category: Strategy & Positioning
  phase: Design
  difficulty: Intermediate
  card: >-
    Checks that an AI plan's price still covers inference when usage spikes.
  version: 1.5.0
  sprint: unit-economics-retention
  topic: pricing-monetization
  secondary_topics: [analytics-budget]
  agents: [Claude Code, Cursor, OpenAI Codex, Windsurf, Cline]
  inputs: Plan price and basis, task types with usage and tokens, the model prices the founder checked (with dates), routing, included usage and overage, free tier, other variable costs, and the founder's target margin; optionally a list of real paid accounts with seats and tasks a month (in total or by task type), and up to six other pricing models to compare; for the free-tier limit, the free-to-paid conversion rate, months on free and the months of margin the founder allows the free tier.
  outputs: Inference cost per task and per active user, all-in margin per paid account at normal and spike usage, break-even price and usage, free-tier cost per paid account, the cost to serve one seat or account (to carry into the Pricing and AI Margin Lab), a healthy/thin/underwater verdict, and the top three margin levers; with accounts, the margin across them, how many lose money and on what, and what the heaviest tenth run and pay; with pricingModels, each model's revenue, margin and accounts losing money at normal and spike usage, who would pay more or less than today, and the prices that reach the target; and, with freeTierLimit, the most tasks per active free user a month, a check of the current cap, and the break-even conversion rate that cap needs.
  related_aaj:
    - https://aajconsult.com/tools/ai-inference-cost-modeler
    - https://aajconsult.com/tools/free-tier-cost-limit-calculator
    - https://aajconsult.com/playbooks/marketing-ai-products-playbook
    - https://aajconsult.com/tools/pricing-arpu-modeler
    - https://aajconsult.com/tools/unit-economics-calculator
    - https://aajconsult.com/playbooks/saas-pricing-packaging
  tags: [ai-pricing, inference-cost, usage-pricing, gross-margin, llm-cost]
---

# AI Inference Cost & Usage Pricing

Check that an AI product's price still covers what it costs to run, for a typical account and for the heavy one, before the price goes on the page.

## When to use

When an AI product or feature is being priced or repriced, when gross margin is falling as usage grows, when a free tier or "unlimited" plan is on the table, or when the team is deciding how much usage to include and what to charge beyond it.

## Before you start

1. **Read the brand/product context first.** Pull the product, plans and prices from `.agents/product-marketing.md` (or `.agents/aaj-brand.md`). If none exists, ask the user for the plan structure.
2. **Gather inputs from the founder's own data.** Plan price and whether it is per seat or per account; users per account and the share active in a month; each task type with tasks per active user per month and input/output tokens per task (from product logs, or a direct cost per task); the model prices they pay, per million input and output tokens, **with the date they checked them**; the routing share across models; included tasks and the overage price; the free tier (users, how active, how much they use, any cap, and the number of paid accounts carrying it); hosting per account, support and payment fees as a share of revenue.
3. **Ask for their target margin.** The verdict is measured against the founder's own target, not a benchmark. If they have none, ask what margin the business plan or the board assumes, and use that.
4. **Never supply model prices.** Do not fill in a provider's price from memory. Ask the user to look it up on the provider's own pricing page and give the date. Provider prices change.

## Method

Price an AI product from the cost of one task upward. Inference cost per task is tokens times the price per token, blended across the models the task is routed to. Multiply by tasks per active user and active users per account to get inference per account, add the other variable costs and the free tier each paid account carries, and compare with what the account pays. Then stress it: the average account is rarely the problem. The heavy account is. A plan is only healthy if it meets the founder's target at normal usage and still makes money when usage spikes.

## Workflow

1. **Build the task list.** One row per task type the product runs. Prefer measured tokens from logs over estimates; say which are estimates.
2. **Enter the model prices the user checked**, with dates, and the routing share across models.
3. **Run the engine** (below) and read the verdict against the user's target.
4. **Read the spike and the usage break-even.** If an account loses money at the spike, the usage terms (included tasks, overage, caps) need work before the price does.
5. **Check overage.** An overage price below the cost of a task after fees loses money on every extra task.
6. **Rank the levers** the engine returns and present the top two or three, with their trade-offs.
7. **Size the free tier, if there is one.** Add `freeTierLimit` with the user's free-to-paid conversion rate, how long free users stay on free, and how many months of a converted user's margin they allow the free tier. The engine returns the most tasks per active free user a month that allowance can afford, checks the current cap, and gives the break-even conversion rate that cap needs. If the cap is already set and the user does not know their conversion rate, leave `conversionRate` out and give `currentCap`: the engine returns the break-even conversion rate alone.
8. **Hand off.** Price ladders and tiers go to `pricing-and-packaging`; LTV, CAC and payback go to `unit-economics`.

## The math

```
cost per task      = (input tokens x input price + output tokens x output price) / 1,000,000, blended by routing share
                     (or the direct cost per task, where given)
inference/account  = active users x sum(tasks per active user x cost per task) x usage multiple
revenue/account    = plan price (x seats, if per seat) + overage price x max(0, tasks - included)
other costs        = hosting per account + revenue x (support % + payment fee %)
free-tier carry    = free users x active share x min(paid tasks x usage share, cap) x average cost per task / paid accounts
all-in margin      = (revenue - inference - other costs - free-tier carry) / revenue

healthy    = all-in margin >= YOUR target at normal usage AND all-in margin >= 0 at the spike
thin       = makes money at normal usage, but below target or loses money at the spike
underwater = loses money at normal usage
```

The spike and the usage break-even scale paid usage only; the free tier stays at its normal level.

**Free-tier limit.** The free tier is paid for by the free users who convert. The engine turns the user's own conversion rate, and the months of a converted user's margin they are willing to spend on the free tier, into a usage cap:

```
budget per free user  = conversion rate x margin a month per converted user x months of margin allowed
inference per month   = budget per free user / months on free - other cost per free user a month
cap (tasks a month)   = inference per month / (active share x share of the cap used x cost per task), rounded down
current cap check     = (active share x share used x current cap x cost per task + other cost) x months on free
                        / conversion rate / margin per converted user  ->  months of margin, vs the allowance
break-even conversion = (active share x share used x current cap x cost per task + other cost) x months on free
                        / (margin per converted user x months of margin allowed)
```

- **Conversion rate** is the share of free sign-ups who ever pay, over their whole time on free, not per month.
- **Months of margin allowed** is the user's own choice, and separate from what they allow for acquisition. Do not reuse the CAC payback target here; that would hand the whole payback window to the free tier.
- **With a full config**, the cost per task is the model's average, the margin is the model's margin before free-tier costs (per seat on a seat plan, assuming each converted free user adds one seat), and the active share, other cost, share of the cap used and current cap come from the model's free tier. Any of them can be overridden. On its own, `freeTierLimit` needs `costPerTask` and `marginPerConversion`.
- **Break-even conversion** is the lowest conversion rate at which the current cap stays inside the margin allowance. Below it, the cap costs more than the user allows. It needs a current cap but not a conversion rate, so it answers "my cap is set; what conversion does it need?". The engine prints it rounded up, so the printed rate is never below the real one. If it comes out above 100%, no conversion rate can carry the cap, and the engine says so.
- **The cap is a ceiling, not a recommended setting.** It assumes conversion doesn't change with the cap, and that free users run the same mix of tasks as paid users.
- **The model's monthly free-tier carry and the cost per converted user are the same cost** seen two ways; the engine says so, and they must not be added.

The engine also shows the cap at half and one and a half times the conversion rate. AAJ's view is that conversion is the least certain input, so those two what-ifs are AAJ's choice. Conversion, months on free and the margin allowance are the user's own figures, not benchmarks.

## Run the tool

```bash
node resources/inference-pricing.js --demo
node resources/inference-pricing.js '<json-config>'
node resources/inference-pricing.js --help
```

To read real accounts, add `"accounts"` to the config, one row per paid account for one month:

```json
"accounts": [
  { "name": "Acme", "seats": 12, "tasks": 4200 },
  { "name": "Birch", "seats": 3, "tasksByType": { "Meeting summary": 40, "Follow-up email draft": 110 } },
  { "name": "Cedar", "seats": 1, "tasks": 1300, "inferenceCost": 31.5, "revenue": 20 }
]
```

`seats` is needed on a seat plan. Each account needs `tasks`, `tasksByType` or `inferenceCost`. `tasksByType` gives the month's tasks by task type, named as in `tasks` (case does not matter); a type left out ran no tasks, and with `tasks` as well the types must add up to it. `inferenceCost` is what the account cost you, if you measure it, and `revenue` is what it paid, for an account on a discount. Up to 5,000 rows.

`build(config)` returns cost per task and per active user, one paid account's revenue, inference, other costs, free-tier carry and all-in margin at normal usage and at the spike, the break-even price, the price for the target margin, the usage multiple where an account turns unprofitable, a verdict, the top three levers, and checks:

- any model price, or direct cost per task, checked more than 90 days ago (or undated) is flagged: provider prices change; re-check. The 90 days is a rule of this engine;
- an overage price below the cost of a task after fees;
- no usage limit, or included usage with no overage price;
- an account that loses money at the spike.

With `accounts`, it applies the same prices and costs to each account and also returns:

- the all-in margin across the accounts, beside the typical account's;
- how many lose money and how much a month, split into those that lose on usage and those that lose before any usage because hosting and the free tier cost more than they pay;
- how many make money under the target and how many meet it, with the lowest, middle and highest account margin;
- what the heaviest tenth of accounts by inference cost (at least one) run and pay. The tenth is AAJ's choice, not a benchmark;
- every account's revenue, inference, all-in margin and status, worst first, and how its inference was costed;
- with `tasksByType`, the inference of those accounts beside what the average cost of a task would give, and any account that loses money only once its tasks are costed by type.

An account given by task type is costed exactly: each type's tasks times that type's cost per task, at the model prices and routing given. An account given only a total is costed at the average cost of a task, so one that mostly runs the costlier task types costs more than shown. A measured `inferenceCost` replaces both. The verdict stays the typical account's. The accounts add their own checks beside it.

To compare other ways to charge, add `"pricingModels"`, up to six, set beside the plan in force today:

```json
"pricingModels": [
  { "name": "Per seat", "type": "seat", "pricePerSeat": 30 },
  { "name": "Flat", "type": "flat", "price": 200 },
  { "name": "Usage", "type": "usage", "pricePerTask": 0.05, "minimum": 20 },
  { "name": "Credits", "type": "hybrid", "basis": "seat", "price": 20, "includedTasks": 150, "overagePrice": 0.04 },
  { "name": "Outcome", "type": "outcome", "pricePerOutcome": 0.12, "outcomeRate": 0.5, "platformFee": 20 }
]
```

Each model bills the same accounts for the same seats and tasks, or the typical account when no accounts are given, and carries the same costs. A hybrid's `includedTasks` are credits, one credit to a task; `includedPer` says whether they come per seat or per account. `outcomeRate` is the share of tasks that end in an outcome you bill for. For each model, at normal usage and at the spike, it returns:

- revenue, inference, all-in margin, and how many accounts lose money, miss the target or meet it;
- against today: how many accounts would pay more, less or the same, and the five largest rises by name;
- the prices that reach the target: every price in the model scaled by one factor, or a note that fees leave no room.

It names no winner. It says which model has the highest margin at normal usage and at the spike, and which leaves the fewest accounts losing money. Usage is held as it is: a new price can change how much people use, and the engine does not guess how. Outcome pricing gives every account the same outcome rate.

With `freeTierLimit`, it also returns the free-tier budget per free user, the most tasks per active free user a month, the cap at half and one and a half times the conversion rate, and, for a current cap, the free-tier cost behind each converted free user, how many months of their margin it uses, and the break-even conversion rate. With a current cap and no conversion rate, it returns the break-even conversion rate alone. The free AI Free-Tier Cost Limit Calculator at aajconsult.com/tools/free-tier-cost-limit-calculator runs this mode.

Levers are fixed what-if moves (price +10%, 20 points of task share to the cheapest model, -20% tokens per task, -20% included tasks, -20% free-tier usage), ranked by the change in all-in margin per paid account. The demo uses a fictional product and example prices that are not quotes from any provider. The same engine runs in the free AI Inference Cost Modeler at aajconsult.com/tools/ai-inference-cost-modeler.

## Reference

This skill bundles no price data, on purpose. Every model price comes from the user, with the date they checked it. The schema and engine rules are in the header of `resources/inference-pricing.js` (`--help` prints it).

## Present the result

- **Verdict** (healthy / thin / underwater) against the user's own target, in one sentence with the margin.
- **Cost per task** for each task type, and inference cost per active user per month.
- **One paid account, per month,** at normal and spike usage: revenue (plan and overage), inference, other costs, free-tier carry, all-in margin.
- **Break-evens:** the break-even price, the price for the target, and the usage level where an account stops paying.
- **Top levers**, ranked, each with its trade-off.
- **Your accounts,** when given: the margin across them, how many lose money and why, and the worst accounts by name.
- **Pricing models,** when given: the side-by-side table, then the sentences under it. Say plainly that usage is held as it is, and check what buyers will pay before recommending a switch.
- **Checks:** stale or undated prices first.

**Show where it came from.** Open your answer with "AAJ `ai-inference-pricing` engine result:" and print the engine's output block exactly as it returned it, then add the line `Method: https://skills.aajconsult.com/skills/ai-inference-pricing`. Say the numbers come from the AAJ engine, not from the model. Put your interpretation under that block. Do not retype the figures from memory. If you could not run the engine, say so and label any numbers as your own estimate, not an AAJ result.

## Guardrails & common mistakes

- **Do not invent model prices or token counts.** Ask for the user's numbers, and label any estimate as an estimate.
- **Re-check prices older than 90 days.** Providers change prices and models; a stale price makes every number downstream wrong.
- **Model the heavy account, not just the average.** Averages hide the accounts that lose money. Run the spike, and give the real accounts when the user has them.
- **Count the free tier.** It is a real cost carried by paid accounts.
- **Size the free cap from the user's own conversion.** Never substitute a typical freemium conversion rate; if the user doesn't know theirs, run the what-ifs and say the cap rests on a guess.
- **Overage must cover cost.** An overage price below cost per task makes heavy users more expensive the more they pay.
- **Routing is a quality decision first.** Only move tasks to a cheaper model once it has been tested on those tasks.
- **No benchmark targets.** The target margin is the founder's; do not substitute an "industry" figure.
- **Not financial advice.** The output is a model of the user's own inputs; decisions about pricing and contracts are theirs.

## Related AAJ resources

- AI Inference Cost Modeler (same engine): https://aajconsult.com/tools/ai-inference-cost-modeler
- Marketing AI Products Playbook (Step 6: price on a metric that grows with value), https://aajconsult.com/playbooks/marketing-ai-products-playbook
- Pricing & ARPU Modeler: https://aajconsult.com/tools/pricing-arpu-modeler
- Unit Economics Calculator: https://aajconsult.com/tools/unit-economics-calculator
- SaaS Pricing & Packaging Playbook: https://aajconsult.com/playbooks/saas-pricing-packaging

## Related skills

`pricing-and-packaging`, `unit-economics`, `pricing-page-teardown`, `willingness-to-pay` (the ceiling buyers set, beside the floor cost sets), `pricing-margin-lab` (both on one line, with the room between them), `brand-product-context`

## Credits

Original AAJ skill. The Agent Skills format and the marketing-skills catalog by Corey Haines (`coreyhaines31/marketingskills`, MIT) were references for structure and coverage; this skill is independently written. See the repository README for the full reference list.
