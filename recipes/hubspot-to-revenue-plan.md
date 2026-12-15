# Recipe: HubSpot counts into `revenue-to-pipeline`

HubSpot's MCP server supplies last period's funnel: how many contacts entered each lifecycle stage, how many deals were created and how many closed won. The `revenue-to-pipeline` engine (Revenue Plan) works back from your target to the leads, MQLs, SQLs, opportunities and wins it takes, month by month, and tests the plan against what HubSpot shows you produce now. The vendor brings the counts and the engine brings the plan, so the agent never estimates a number it could compute: it passes HubSpot's own totals, and the engine works out every rate, count and month.

The engine needs counts only, so no contact or company names leave HubSpot.

**You need:** a HubSpot account you can sign in to, an AI client that supports remote MCP servers, the AAJ engines (installed or as the hosted connector), a revenue target for the period you are planning, your average deal size, your sales cycle in days, and a last period that has ended.

## 1. Connect HubSpot

HubSpot's remote MCP server is at `https://mcp.hubspot.com`. You sign in with OAuth, and every action runs with your own HubSpot permissions.

- **Claude:** Settings → Connectors → Browse → HubSpot → Connect. It needs a paid Claude plan (Pro, Max, Team or Enterprise).
- **ChatGPT:** Settings → Apps → HubSpot → Connect.
- **Other clients:** create an MCP connector in HubSpot and use its client ID and secret in a client that supports OAuth with PKCE.

Super Admins, and users with App Marketplace Access, can connect straight away. Anyone else needs a Super Admin to approve the connector first.

The server can also create and update records. This recipe only reads, so set the connector's write tools to need approval and decline any write.

**No connection?** Export your contacts from HubSpot as CSV with the "Date entered" properties and use **Fill from a CRM export** on [Revenue Plan](https://aajconsult.com/tools/revenue-to-pipeline-planner). It counts the records that entered each stage between two dates, in your browser, and uploads nothing. A contacts export counts opportunities and wins as contacts, not deals; see the first check in section 6.

## 2. Add the AAJ engines

Either one works:

- **Hosted, no install:** add `https://mcp.aajconsult.com/mcp` as a custom connector. The engine is `revenue-to-pipeline`.
- **In a coding agent:** `npx skills add sarojkjha/aaj-marketing-skills --skill revenue-to-pipeline`.

## 3. Give your agent this prompt

```
Use HubSpot to plan [period, such as Q1 2027] with the AAJ revenue-to-pipeline
engine. Read only; change nothing in HubSpot.

Last period: [first day] to [last day], a period that has ended.
Last complete month: [first day] to [last day].
Pipeline: [pipeline name].

1. With search_properties, find the internal names of these properties.
   Contacts: "Date entered" for the lifecycle stages Lead, Marketing Qualified
   Lead and Sales Qualified Lead. Deals: Create date, Close date, Pipeline and
   Is Closed Won.
2. Last period's counts. Run one search_crm_objects for each line below and
   take the total HubSpot reports. Do not fetch, list or count records
   yourself.
   - leads: contacts whose "Date entered" Lead is in last period
   - mqls: contacts whose "Date entered" Marketing Qualified Lead is in it
   - sqls: contacts whose "Date entered" Sales Qualified Lead is in it
   - opps: deals in the pipeline whose Create date is in it
   - wins: deals in the pipeline with Is Closed Won true and a Close date in it
   If my team does not use a stage, tell me and leave it out.
3. Now, per month: the same totals for leads, mqls, sqls and opps in the last
   complete month.
4. Ask me for the revenue target, the average deal size, the months in the
   period, the sales cycle in days from a new lead to a win, and the start
   month as YYYY-MM.
5. Ask me whether to add checks, and take only my own figures for them: the
   cost of one lead (or one opportunity, or one win) and the budget; gross
   margin and whether deals recur; the sales team (ramped reps, annual quota,
   expected attainment, and for a hiring plan, new hires by month, months to
   full quota, attrition a year and backfill months).
6. Call run_engine with engine "revenue-to-pipeline" and input
   { target, dealSize, periodMonths, period, startMonth, salesCycleDays,
   last: { leads, mqls, sqls, opps, wins }, current: { leads, mqls, sqls, opps },
   costPer, budget, grossMargin, recurring, capacity }. Leave out anything I
   did not give and any stage my team does not use. Pass HubSpot's totals as
   numbers, exactly as reported.
7. Report the engine's output as printed. Do not recompute or round it.
```

## 4. How HubSpot's fields map to the engine

| Engine input | From HubSpot | Note |
|---|---|---|
| `last.leads` | Contacts with "Date entered" Lead in last period | HubSpot's search total. "The date and time when the contact or company entered the stage" |
| `last.mqls` | Contacts with "Date entered" Marketing Qualified Lead in last period | |
| `last.sqls` | Contacts with "Date entered" Sales Qualified Lead in last period | |
| `last.opps` | Deals in the pipeline with Create date in last period | "The date the deal was created." HubSpot sets it, but users can edit it |
| `last.wins` | Deals in the pipeline with Is Closed Won true and Close date in last period | Wins are deals, so they match the deal size and a target in revenue. HubSpot sets a deal's close date to the day it moves into a closed-won stage, unless that automation is turned off in the pipeline's settings |
| `current` | The same totals for the last complete month | Already a monthly figure, so nothing is divided |
| `target` | You | New revenue to win in the period |
| `dealSize` | You | Average new revenue per win, on the same basis as the target |
| `periodMonths`, `period`, `startMonth` | You | `startMonth` labels the month-by-month plan and needs the sales cycle |
| `salesCycleDays` | You | Days from a new lead to a win. It places the top of the funnel one cycle before the wins it feeds |
| `costPer`, `budget`, `grossMargin`, `recurring`, `capacity` | You | Optional checks. The engine holds no costs, quotas, ramps or benchmarks |

The engine derives each rate as the next stage's count ÷ this stage's count, so a rate is only as good as the two counts behind it.

The input the engine receives looks like this (Example Co. is fictional and so is every figure):

```json
{
  "target": 600000,
  "dealSize": 25000,
  "periodMonths": 3,
  "period": "Q1 2027",
  "startMonth": "2027-01",
  "salesCycleDays": 75,
  "last": { "leads": 2400, "mqls": 840, "sqls": 300, "opps": 120, "wins": 30 },
  "current": { "leads": 450, "mqls": 160, "sqls": 70, "opps": 20 }
}
```

For that input the engine says the quarter takes 24 wins, 96 opportunities, 240 SQLs, 672 MQLs and 1,920 leads. Opportunities are furthest short: 20 a month now against 32 needed, 37.5% below. The most today's volume supports is about $375,000, 62.5% of the target. At a 75-day cycle, 1,280 of the 1,920 leads have to be created in November and December, before the quarter starts.

## 5. Plan this quarter's gap from the forecast

Run the [HubSpot forecast recipe](hubspot-to-pipeline-forecast.md) first, then ask your agent to plan the gap with `revenue-to-pipeline`, carrying three figures from the forecast engine's JSON:

| Revenue Plan input | From the `pipeline-and-forecast` JSON |
|---|---|
| `target` | `leftToClose`: the target minus what has closed won |
| `expected` | `weightedOpen`: the open deals weighted by their probabilities |
| `dealSize` | `needed.averageDealSize`, unless you give your own. With no average given to the forecast, it is the average of the open deals, and the forecast says so |

Give `periodMonths` as the whole months left in the quarter, at least 1. This is the same hand-off the Pipeline Forecast Calculator makes when it opens Revenue Plan. With a sales cycle longer than the time left, the month-by-month plan shows the top of the funnel had to exist before today: new pipeline mostly lands next quarter, which the forecast's lever says too.

## 6. Before you trust it

- **Contacts and deals are different records.** Several contacts can sit on one deal, so the step from SQLs (contacts) to opportunities (deals) mixes the two. If the engine refuses because a later stage is larger than the one before it, leave the SQL stage out, or count opportunities as contacts with "Date entered" Opportunity and say so.
- **Skipped stages.** A contact that jumps a stage has no "Date entered" for the stage it skipped, so a stage can count fewer than the one after it. The engine refuses counts that grow down the funnel and names them; leave out a stage your team skips.
- **Rates from one period's counts are approximate.** Deals that cross from one period into the next make them so. Use a period that has ended, and the last two quarters where you can.
- **Dates near the edges.** HubSpot returns dates and times in UTC and shows them in the viewer's time zone, so a record within a day of a period's first or last day can land on the other side of it.
- **Deal size and cycle are yours.** The forecast engine's average is of open deals, not of deals won; give your own if you track it.
- **One pipeline at a time.** Count deals in the pipeline you plan for.
- **Totals, not rows.** This recipe never pages through records, so HubSpot's limit of 10,000 results per search does not cut the counts short. If your client cannot read a search total, ask it to say so rather than count rows.

## Sources

Checked on December 15, 2026.

- [Integrate with the remote HubSpot MCP server](https://developers.hubspot.com/docs/apps/developer-platform/build-apps/integrate-with-the-remote-hubspot-mcp-server) (HubSpot developer docs): server URL, OAuth with PKCE, the tools `search_crm_objects` and `search_properties`, up to 200 results a page
- [CRM search guide](https://developers.hubspot.com/docs/api-reference/search/guide) (HubSpot developer docs): every search response carries a `total`, and a query returns 10,000 results at most
- [Use lifecycle stages](https://knowledge.hubspot.com/records/use-lifecycle-stages) (HubSpot Knowledge Base): the default stages and the "Date entered" properties
- [HubSpot's default deal properties](https://knowledge.hubspot.com/properties/hubspots-default-deal-properties): Create date, Close date and when HubSpot sets it, Is Closed Won
- [CRM API: Properties](https://developers.hubspot.com/docs/api-reference/latest/crm/properties/guide) (HubSpot developer docs): date and time values come back in UTC and show in the viewer's time zone
- [Set up and use the HubSpot connector for Claude](https://knowledge.hubspot.com/integrations/set-up-and-use-the-hubspot-connector-for-claude): plans, approval, connection steps
- Engine spec: [revenue-to-pipeline](../docs/engines/revenue-to-pipeline.md)
