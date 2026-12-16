# HubSpot in Claude, with the AAJ engines

Claude can read your live HubSpot data through HubSpot's own connector, and run AAJ's engines through AAJ's. Put the two together and you can ask "will we hit the number this quarter?" in plain words: Claude pulls the deals and counts from HubSpot, and an AAJ engine computes the answer the same way every time, from code you can read.

AAJ never connects to your HubSpot account and never sees your login. HubSpot's connector does the reading, under your own HubSpot permissions.

## Set up, once

1. **Connect HubSpot.** In Claude: Settings → Connectors → Browse → HubSpot → Connect. It needs a paid Claude plan (Pro, Max, Team or Enterprise). Super Admins, and users with App Marketplace Access, can connect straight away; anyone else needs a Super Admin to approve the connector first.
2. **Add the AAJ engines.** In Claude: Settings → Connectors → Add custom connector. Paste `https://mcp.aajconsult.com/mcp`, name it "AAJ Marketing Engines", and save. No sign-in.
3. **Keep HubSpot read-only for this.** HubSpot's connector can also create and update records. Set its write tools to need approval, and decline any write while you use these recipes.

## What to ask

Each recipe gives you a prompt to paste, the field-by-field mapping and the checks to make before you trust the answer.

| You want to know | Recipe | AAJ engine | What you get |
|---|---|---|---|
| Will we hit the number this quarter? | [HubSpot deals into the forecast](hubspot-to-pipeline-forecast.md) | `pipeline-and-forecast` | What has closed won, a weighted forecast, commit against best case, the team's call beside it, a roll-up by owner, coverage against your win rate, deals that have gone quiet or stayed open too long, the chance of reaching the target and the one lever to pull |
| What changed in the pipeline since last time? | [HubSpot deals into the forecast](hubspot-to-pipeline-forecast.md), with your earlier run's input | `pipeline-and-forecast` | The period's pipeline then and now, and what moved it: new, pulled in, raised, cut, pushed out, won, lost |
| What does next quarter's target take? | [HubSpot counts into Revenue Plan](hubspot-to-revenue-plan.md) | `revenue-to-pipeline` | The leads, MQLs, SQLs, opportunities and wins it takes, month by month, the stage furthest short today, and the most revenue today's volume supports |
| How do we close this quarter's gap? | Run the forecast, then [plan the gap](hubspot-to-revenue-plan.md#5-plan-this-quarters-gap-from-the-forecast) | `pipeline-and-forecast`, then `revenue-to-pipeline` | The forecast's gap, worked back into the volume it takes and when it had to start |
| Where did the funnel leak? | [HubSpot contacts into the funnel leak finder](hubspot-to-funnel-leak.md) | `funnel-leak-finder` | The funnel for two periods and the stage that cost the most wins |

A good answer opens with the line "AAJ `<engine>` engine result:", prints the engine's output block and keeps its Method link. If you see numbers with no engine block, ask Claude to run the engine.

## Where your data goes

- **HubSpot to Claude.** Claude reads what the recipe asks for, and only what your HubSpot user can see. As with anything you give an AI assistant, it is processed under your Claude account's terms.
- **Claude to AAJ.** Only the engine's inputs go to AAJ's hosted server, which runs them in memory and keeps no copy. Revenue Plan needs counts only. The forecast takes each open deal's name, amount, probability and dates; you can ask Claude to replace deal names with labels such as "Deal 1".
- **Want nothing to reach AAJ?** Run the engines on your own machine with the [local server](../docs/install.md), or use the free tools at [aajconsult.com/tools](https://aajconsult.com/tools) with a HubSpot export, which read files in your browser.

## What it does not do

- **No sync.** Each answer is a fresh read when you ask. Nothing is stored or scheduled, and the AAJ web tools do not connect to HubSpot.
- **Big accounts.** HubSpot returns up to 200 records a page and up to 10,000 for any one search. The Revenue Plan recipe reads totals only, so it is not cut short; the forecast and funnel leak recipes read rows, so keep to one pipeline and periods that fit.
- **Default lifecycle stages.** The recipes read HubSpot's default stages. Map custom stages to the nearest default yourself, or leave them out.
- **The engine is only as good as the CRM.** Stale probabilities, default close dates and skipped stages flow straight into the answer. Each recipe lists what to check.

Using ChatGPT or another client? The recipes work there too; only the connection steps change, and each recipe lists them.

## Sources

Checked on December 15, 2026.

- [The remote HubSpot MCP server](https://developers.hubspot.com/docs/build-with-ai/remote-mcp-server) (HubSpot developer docs): HubSpot's connectors for Claude, ChatGPT, Copilot and Gemini run on it
- [Set up and use the HubSpot connector for Claude](https://knowledge.hubspot.com/integrations/set-up-and-use-the-hubspot-connector-for-claude): plans, approval, connection steps
- [Integrate with the remote HubSpot MCP server](https://developers.hubspot.com/docs/apps/developer-platform/build-apps/integrate-with-the-remote-hubspot-mcp-server): OAuth, user permissions, up to 200 results a page
- [CRM search guide](https://developers.hubspot.com/docs/api-reference/search/guide): 10,000 results at most for any one query
- AAJ: [install guide](../docs/install.md) and [what happens to your data](../README.md#what-happens-to-your-data)
