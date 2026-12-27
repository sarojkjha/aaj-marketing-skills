/**
 * AAJ Engines — hosted MCP server on Cloudflare Workers (roadmap R6, Oct 10, 2026).
 *
 * The same five tools as the local server (platform/mcp/server.mjs), shared
 * through platform/mcp/core.mjs: list_engines, describe_engine, run_engine,
 * search_skills, get_skill. Founders add one URL as a custom connector in Claude
 * or ChatGPT instead of cloning the repo.
 *
 * Transport: MCP "Streamable HTTP", stateless. POST /mcp with a JSON-RPC message
 * (or a batch) returns application/json; notifications return 202. A GET /mcp
 * that asks for a stream (Accept: text/event-stream) returns 405 (no
 * server-initiated stream); a GET from a browser or a search crawler (Accept:
 * text/html) gets the info page, marked noindex.  No accounts, no storage: engines are
 * deterministic and make no network calls, and the server keeps no copy of what a
 * client sends. Cloudflare's per-request logs are off (wrangler.jsonc); only error
 * lines, which carry no inputs, reach Workers Logs.
 *
 * Build: node platform/mcp-worker/build.mjs   (regenerates engines.generated.mjs)
 * Version: GET /version returns the build stamp (commit, build time, engine count,
 * engine hash); /health and the MCP initialize response carry it too.
 * Deploy: see platform/mcp-worker/README.md
 */
import { createServer, firstSentence, versionWithBuild, MAX_OUTPUT_BYTES, SERVER_NAME, SERVER_VERSION, SKILLS_SITE } from "../mcp/core.mjs";
import { SKILLS, ENGINES, RUNNERS, COUNTS, BUILD } from "./engines.generated.mjs";

const MAX_BODY_BYTES = 256 * 1024;
const RATE_PER_MINUTE = 60; // messages per client IP per minute, per isolate: a guard against loops, not a quota
const MAX_BATCH = 20;       // JSON-RPC messages in one POST
const MAX_TRACKED_IPS = 5000;

// One isolate serves many people, so no engine may change a built-in prototype
// (an input key of "__proto__" must never leak into the next request). Frozen
// once at start; engines that try fail on their own input, not on anyone else's.
for (const proto of [Object.prototype, Array.prototype, Function.prototype, String.prototype, Number.prototype, Boolean.prototype]) Object.freeze(proto);

/* ------------------------------------------------------------------ *
 * In-process engine runner
 * ------------------------------------------------------------------ */

const EXIT = Symbol("aaj-exit");

function fmt(v) {
  if (typeof v === "string") return v;
  if (v instanceof Error) return v.stack || v.message;
  try { return typeof v === "object" ? JSON.stringify(v, null, 2) : String(v); } catch { return String(v); }
}

export function runInProcess(engine, argv) {
  const fn = RUNNERS[engine.id];
  if (!fn) return { spawnError: "engine not bundled" };
  const out = [], err = [];
  let size = 0, capped = false;
  const push = (arr, s) => {
    if (size >= MAX_OUTPUT_BYTES) { capped = true; return; }
    size += s.length;
    arr.push(s);
  };
  let code = null;
  const proc = {
    argv: ["node", engine.file, ...argv],
    env: { NODE_ENV: "production" },
    platform: "linux",
    exitCode: undefined,
    stdout: { write: (s) => { push(out, String(s)); return true; }, isTTY: false },
    stderr: { write: (s) => { push(err, String(s)); return true; }, isTTY: false },
    exit: (c) => { if (code === null) code = c === undefined ? (proc.exitCode ?? 0) : Number(c) || 0; throw EXIT; },
    on: () => proc,
    cwd: () => "/",
  };
  const con = {
    log: (...a) => push(out, a.map(fmt).join(" ") + "\n"),
    info: (...a) => push(out, a.map(fmt).join(" ") + "\n"),
    warn: (...a) => push(err, a.map(fmt).join(" ") + "\n"),
    error: (...a) => push(err, a.map(fmt).join(" ") + "\n"),
    table: (x) => push(out, fmt(x) + "\n"),
  };
  const req = (m) => {
    if (m === "fs" || m === "node:fs") {
      return {
        readFileSync: (p) => {
          if (p === engine.file) return engine.head; // engines print their own header for --help
          throw new Error("Reading files is not available on the hosted server. Pass the data in `input` instead.");
        },
        existsSync: () => false,
      };
    }
    if (m === "path" || m === "node:path") {
      return { join: (...p) => p.join("/"), basename: (p) => String(p).split("/").pop(), dirname: (p) => String(p).split("/").slice(0, -1).join("/") || "/", resolve: (...p) => p.join("/") };
    }
    throw new Error(`Module "${m}" is not available on the hosted server.`);
  };
  const mod = { exports: {} };
  mod.require = req;
  req.main = mod;
  try {
    fn(con, proc, req, mod, mod.exports, engine.file, engine.file.split("/").slice(0, -1).join("/"));
  } catch (e) {
    if (e !== EXIT) {
      push(err, fmt(e) + "\n");
      if (code === null) code = 1;
    }
  }
  if (code === null) code = proc.exitCode ?? 0;
  // An engine that catches everything may print our exit sentinel; never show it.
  const clean = (a) => a.join("").replace(/Symbol\(aaj-exit\)\n?/g, "");
  return { code, out: clean(out), err: clean(err), capped };
}

/* ------------------------------------------------------------------ *
 * Server
 * ------------------------------------------------------------------ */

const engines = new Map(ENGINES.map((e) => [e.id, e]));
const server = createServer({
  skills: SKILLS,
  engines,
  run: async (e, argv) => runInProcess(e, argv),
  log: (...a) => console.log("[aaj-engines]", ...a),
  transport: "http",
  build: BUILD,
});

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "POST, GET, OPTIONS",
  "access-control-allow-headers": "content-type, accept, mcp-protocol-version, mcp-session-id, authorization",
  "access-control-expose-headers": "mcp-session-id",
  "access-control-max-age": "86400",
};
// The info page is for people, not search results: noindex in the header as well as
// in the page, so a crawler that skips the HTML still sees it.
const HTML_HEADERS = { "content-type": "text/html; charset=utf-8", "x-robots-tag": "noindex", ...CORS };
const json = (body, status = 200, extra = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...CORS, ...extra } });

const hits = new Map();
/** Count `n` messages for this IP; true when it is over the per-minute limit. */
function limited(ip, n = 1) {
  const now = Date.now(), win = 60_000;
  const h = hits.get(ip);
  if (!h || now - h.start > win) {
    if (hits.size >= MAX_TRACKED_IPS) hits.clear(); // checked before every insert, so the map can't grow without bound
    hits.set(ip, { start: now, n });
    return n > RATE_PER_MINUTE;
  }
  h.n += n;
  return h.n > RATE_PER_MINUTE;
}

function infoPage(origin) {
  const url = `${origin}/mcp`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>AAJ Engines MCP server</title><meta name="robots" content="noindex">
<style>body{font-family:system-ui,-apple-system,sans-serif;max-width:680px;margin:40px auto;padding:0 16px;line-height:1.55;color:#142338}code{background:#f2efe8;padding:2px 6px;border-radius:5px}a{color:#c45a00}</style></head><body>
<h1>AAJ Engines</h1>
<p>An MCP server with ${ENGINES.length} runnable marketing engines and ${SKILLS.length} skills from <a href="${SKILLS_SITE}">AAJ's open-source skills</a>. Your AI assistant can find the right method for a problem and run the maths on your numbers instead of estimating.</p>
<p><strong>Connect:</strong> add a custom connector (remote MCP server) with the URL <code>${url}</code>. No sign-in.</p>
<p><strong>Your data:</strong> the engines run in memory and make no network calls, and this server keeps no copy of what you send. Cloudflare keeps error logs (no inputs) for up to 7 days. Your AI assistant's provider still sees what you give the assistant, under your own account's terms. Don't send customer names or emails; no engine needs them.</p>
<p>Prefer to run it locally? Clone <a href="https://github.com/sarojkjha/aaj-marketing-skills">the repo</a> and see platform/mcp/README.md.</p>
<p>${SERVER_NAME} ${versionWithBuild(BUILD)}, built ${BUILD.builtAt.slice(0, 10)} (<a href="/version">version details</a>)</p></body></html>`;
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });

    if (url.pathname === "/" || url.pathname === "") {
      return new Response(infoPage(url.origin), { headers: HTML_HEADERS });
    }
    // The published counts (platform/lib/counts.mjs), the same object as counts.json
    // in the repo. Any page can read it instead of typing a number.
    if (url.pathname === "/counts.json") {
      return new Response(JSON.stringify(COUNTS, null, 2) + "\n", {
        headers: { "content-type": "application/json; charset=utf-8", "cache-control": "public, max-age=300", ...CORS },
      });
    }
    if (url.pathname === "/health") {
      return json({ ok: true, server: SERVER_NAME, version: SERVER_VERSION, skills: SKILLS.length, engines: ENGINES.length, commit: BUILD.commit, builtAt: BUILD.builtAt, engineHash: BUILD.engineHash });
    }
    // What this deploy was built from, so a stale deploy shows up: compare commit with
    // main and engineHash with `node platform/mcp/server.mjs --version` in a checkout.
    if (url.pathname === "/version") {
      return json(BUILD, 200, { "cache-control": "no-store" });
    }
    if (url.pathname !== "/mcp") return json({ error: "Not found. The MCP endpoint is /mcp; counts are at /counts.json; the build stamp is at /version." }, 404);

    if (request.method === "GET" || request.method === "HEAD") {
      // An MCP client asks for a server-to-client stream with Accept: text/event-stream,
      // and this server offers none, so it gets 405, as the Streamable HTTP spec allows.
      // A browser or a search crawler asks for text/html: it gets the info page, marked
      // noindex. Googlebot reported the old 405 here as "Blocked due to other 4xx issue"
      // in Search Console (Dec 24, 2026).
      const accept = request.headers.get("accept") || "";
      const body = (text) => (request.method === "HEAD" ? null : text);
      if (/text\/html/i.test(accept) && !/text\/event-stream/i.test(accept)) {
        return new Response(body(infoPage(url.origin)), { headers: HTML_HEADERS });
      }
      return new Response(body("This server does not open a server-to-client stream. POST JSON-RPC messages to /mcp."), { status: 405, headers: { allow: "POST, OPTIONS", ...CORS } });
    }
    if (request.method === "DELETE") return new Response(null, { status: 405, headers: { allow: "POST, OPTIONS", ...CORS } });
    if (request.method !== "POST") return json({ error: "Method not allowed" }, 405, { allow: "POST, OPTIONS" });

    const ip = request.headers.get("cf-connecting-ip") || "unknown";
    const tooMany = () => json({ jsonrpc: "2.0", id: null, error: { code: -32000, message: `Too many requests: up to ${RATE_PER_MINUTE} a minute. Wait a minute and try again.` } }, 429, { "retry-after": "60" });
    if (limited(ip)) return tooMany();

    const len = Number(request.headers.get("content-length") || 0);
    if (len > MAX_BODY_BYTES) return json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Request too large." } }, 413);
    let body;
    try {
      const raw = await request.text();
      if (raw.length > MAX_BODY_BYTES) return json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Request too large." } }, 413);
      body = JSON.parse(raw);
    } catch {
      return json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, 400);
    }

    const batch = Array.isArray(body);
    const msgs = batch ? body : [body];
    if (!msgs.length) return json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Empty batch" } }, 400);
    if (msgs.length > MAX_BATCH) return json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: `Batch too large: at most ${MAX_BATCH} messages.` } }, 413);
    // Every message in a batch counts toward the limit (the first was counted above).
    if (msgs.length > 1 && limited(ip, msgs.length - 1)) return tooMany();
    const results = [];
    for (const m of msgs) {
      if (!m || typeof m !== "object" || m.jsonrpc !== "2.0" || typeof m.method !== "string") {
        if (m && typeof m === "object" && ("result" in m || "error" in m)) continue; // a client's response to us: nothing to do
        results.push({ jsonrpc: "2.0", id: m?.id ?? null, error: { code: -32600, message: "Invalid Request" } });
        continue;
      }
      try {
        const r = await server.handle(m);
        if (r) results.push(r);
      } catch (e) {
        if (m.id !== undefined && m.id !== null) results.push({ jsonrpc: "2.0", id: m.id, error: { code: -32603, message: `Internal error: ${firstSentence(e.message, 200)}` } });
      }
    }
    if (!results.length) return new Response(null, { status: 202, headers: CORS });
    return json(batch ? results : results[0]);
  },
};
