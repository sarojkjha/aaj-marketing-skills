# Hosted AAJ Engines MCP server (Cloudflare Worker)

**Live at `https://mcp.aajconsult.com/mcp`** (`/health` on the same host). The first address, `https://aaj-engines-mcp.sarojkjha10.workers.dev/mcp`, stays on for connectors added with it.

This is the same five tools as the local server in `platform/mcp/`, served at one URL. Founders add that URL as a custom connector in Claude, ChatGPT or any MCP client instead of cloning the repo.

| Tool | What it does |
|---|---|
| `list_engines` | Lists every engine |
| `describe_engine` | Shows one engine's inputs |
| `run_engine` | Runs an engine and returns the result |
| `search_skills` | Finds skills that match a search |
| `get_skill` | Returns one skill's full method |

- **No sign-in, no storage.** The engines run in memory and make no network calls, and the server keeps no copy of what a client sends. Cloudflare's per-request logs are off (`invocation_logs: false`); error logs, which carry no inputs, are kept for up to 7 days. Your agent's model provider still sees what you give the agent.
- **Transport.** MCP Streamable HTTP, stateless:
  - `POST /mcp` returns JSON.
  - Notifications return 202.
  - `GET /mcp` asking for a stream (`Accept: text/event-stream`) returns 405: the server opens no server-to-client stream.
  - `GET /mcp` from a browser or a search crawler (`Accept: text/html`) returns the info page, marked `noindex`, so Search Console doesn't report the endpoint as a 4xx error.
  - `/` is the same short info page, also `noindex`.
  - `/health` returns counts and the build stamp.
  - `/version` returns the build stamp: the git commit the bundle was built from (`-dirty` if the working tree had uncommitted changes), the build time, the skill and engine counts, and the engine hash.
- **Limits.**
  - Request bodies are capped at 256 KB.
  - Each IP gets 60 requests a minute per isolate, which guards against runaway loops. It is not a quota.
  - Every engine demo runs in under 2 ms of CPU, except `willingness-to-pay`: its 500 resamples take about 3 ms once warm and about 30 ms on a cold start.
- **How the engines run without Node.** `build.mjs` compiles each engine file into a plain function, wrapping its unchanged source. `console`, `process`, `require("fs")` and `module` become small stand-ins that capture output and exit codes.
- **Tests.** `test.mjs` checks every engine's `--demo`, `--help` and bad-input output against Node, byte for byte, and also tests the HTTP transport.

## Deploy (Saroj)

You need Node 18+ and a Cloudflare login on your computer.

```bash
git clone https://github.com/sarojkjha/aaj-marketing-skills && cd aaj-marketing-skills
node platform/mcp-worker/build.mjs       # build engines.generated.mjs (not committed; CI builds it too)
node platform/mcp-worker/test.mjs        # parity, transport and build-stamp checks
cd platform/mcp-worker
npx wrangler login                       # once
npx wrangler deploy
```

Wrangler prints the address, `https://aaj-engines-mcp.<your-subdomain>.workers.dev`. The MCP endpoint is that address plus `/mcp`.

### mcp.aajconsult.com
`wrangler.jsonc` serves the worker at `mcp.aajconsult.com` as a custom domain, and keeps the workers.dev address on so connectors added with it keep working. Cloudflare creates the DNS record and certificate on deploy, as long as:
1. aajconsult.com is on the same Cloudflare account as the worker;
2. there is no existing DNS record named `mcp` on that zone;
3. the deploy token (the `CLOUDFLARE_API_TOKEN` secret the publish workflow uses) has **Zone > Workers Routes > Edit** on aajconsult.com, besides **Account > Workers Scripts > Edit**.

If the token lacks the zone permission, the deploy stops with an authentication error. Either add the permission to the token, or add the custom domain once by hand (Workers & Pages > aaj-engines-mcp > Settings > Domains & Routes > Add > Custom domain > `mcp.aajconsult.com`); later deploys then keep it.

Switch the published links (README, server.json, `HOSTED_MCP` in `platform/lib/specs.mjs`, the skills site and the AAJ site) only after `https://mcp.aajconsult.com/health` answers.

### After you deploy
- **Check the server.** `curl https://<host>/health` should return the skill and engine counts.
- **Check what it runs.** `curl https://<host>/version` should show the commit you just deployed and no `-dirty`. Its `engineHash` matches `node platform/mcp/server.mjs --version` in a checkout of the same commit; a different hash means the deploy (or the checkout) is stale. MCP clients see the commit in `serverInfo.version` (`1.2.0+abc1234`) and the whole stamp under `_meta["com.aajconsult/build"]` in the `initialize` response.
- **Try it in Claude.** In Settings → Connectors, choose "Add custom connector" and paste `https://<host>/mcp`. Then ask: "Use the AAJ engines to check my unit economics: CAC $1,200, ARPA $300/month, 80% gross margin, 3% monthly churn."
- **Publish the address.** Send me the URL and I'll add it to the README, the skills site and the AAJ site.

### Redeploy when skills change
After skills are added or edited, run `node platform/mcp-worker/build.mjs`, then `npx wrangler deploy` again.

`engines.generated.mjs` is built from `skills/` and is not committed, so pulls never conflict with it. Always run the build before `wrangler deploy`; the `Catalog counts` workflow builds it and runs the tests on every change.
