#!/usr/bin/env node
/**
 * Golden-output tests for every engine.
 *
 * Each engine has a fixture in platform/test/golden/<engine id>.json holding one
 * or more fixed inputs and the exact output the engine gave when the fixture was
 * recorded: exit code, stdout and stderr, line by line. This runs every engine on
 * its fixtures and fails, engine by engine, on any difference. An engine with no
 * fixture fails too, so a new engine cannot skip the check.
 *
 *   node platform/test/golden.mjs                 # check every engine
 *   node platform/test/golden.mjs --only <id>     # check one engine (repeatable)
 *   node platform/test/golden.mjs --update        # re-record expected output (all, or --only)
 *
 * --update rewrites the "exitCode", "stdout" and "stderr" of every case from a
 * fresh run and keeps each case's name, source and args. For an engine with no
 * fixture it writes one with the engine's built-in worked example (--demo) as
 * its only case. Read the diff before committing: a re-recorded fixture is a
 * claim that the new output is right.
 *
 * Runs are made reproducible: TZ=UTC, an en-US locale (engines format numbers
 * with toLocaleString), and the clock pinned by freeze-clock.cjs, so engines
 * that default "today" to the current date give the same answer every day.
 *
 * Every case also runs under a second language setting (sv_SE) and fails if a
 * single character changes, so "$1,285,543" cannot become "$1 285 543" or
 * "$1.285.543" on another machine, and names sort the same everywhere (Swedish
 * sorts "Ö" after "Z"). The engine's source must also name a locale wherever it
 * formats or sorts: toLocaleString("en-US"), localeCompare(b, "en"),
 * Intl.NumberFormat("en-US"). (Dec 2026: six engines printed "$3.000.000" on a
 * German machine, and eight sorted names by the machine's language.)
 *
 * House style (Dec 2026): no engine prints a spaced em dash, a spaced en dash, a
 * middot or a spaced hyphen used as a dash, in a recorded output or in its --help
 * text. Use a colon, a comma, parentheses or two sentences. A lone dash that
 * stands for "no value" in an aligned column is not punctuation and passes, and
 * so is a minus sign in a formula in the help ("target - expected"). Nor does
 * a recorded output start a line with an all-caps label ("FINDINGS", "NOT VIABLE:",
 * "AAJ PRODUCT LAUNCH"): labels are in sentence case, and acronyms stay as they are.
 * Text the engine repeats from its own input is not checked: the reader's words are theirs.
 *
 * Stage block (Dec 2026): engines that read a figure against a company's ARR band carry one
 * shared block of figures and wording, between "aaj:stage:begin" and "aaj:stage:end". The
 * block must be the same text in every engine that has it.
 *
 * Checkup parity (Dec 2026): the fundraising metrics checkup works its nine figures out with
 * the formulas of unit-economics, lifecycle-and-retention and saas-growth-efficiency. Three
 * sheets are run through all four engines, and any figure that differs fails the checkup.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join, relative, resolve, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { listSkills } from "../lib/catalog.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..", "..");
const FIXTURES = join(HERE, "golden");
const CLOCK = join(HERE, "freeze-clock.cjs");
const NOW = "2026-10-23T12:00:00Z";
const ENV = { NODE_ENV: "production", TZ: "UTC", LANG: "en_US.UTF-8", LC_ALL: "en_US.UTF-8", AAJ_GOLDEN_NOW: NOW };
const OTHER_LOCALE = "sv_SE.UTF-8";
// One space, the dash, then more text or the end of the line. Two or more spaces before
// the dash is a column of values, where the dash stands for "none".
const SPACED_DASH = /\S \u2014(?= \S|$)/;
// The other marks house style keeps out of output: a spaced en dash, a middot, and a spaced
// hyphen between words ("AAJ - PRODUCT LAUNCH", "(no config - demo").
const SPACED_EN = /\S \u2013 \S/;
const MIDDOT = /\u00b7/;
const SPACED_HYPHEN = /(?<=[\p{L}\p{N})\]'"%.!?:])( -)(?= [\p{L}\p{N}($"'])/gu;
const FORMULA = /=|\/ | x |\+ /;   // a help line that shows arithmetic
// A line that opens with an all-caps word of four or more letters, alone, before a colon or before another
// all-caps word. The words here are acronyms and names that are written in capitals.
const CAPS_LABEL = /^[\s\W\d]*?(?:AAJ )?([A-Z][A-Z'\u2019-]{3,})(?=$|:|\]| [A-Z][A-Z'\u2019-]{1,}\b)/u;
const CAPS_OK = new Set(["AAJ", "NIST", "AFINN", "CAPTCHA", "JSON", "HTML", "GDPR", "CCPA", "COPPA", "HIPAA", "FERPA", "SAAS", "ARPA", "ARPU",
  "EBITDA", "MQLS", "SQLS", "TOFU", "MOFU", "BOFU", "ROAS", "SERP", "TELECOMMUTE", "NAICS", "CSAT", "IROAS", "WCAG", "DMARC", "DKIM",
  "OKRS", "KPIS", "ROSCA", "EDPB", "LLMS", "SKUS", "URLS", "APIS"]);
// The first line that breaks house style, ignoring marks the engine repeats from its input.
function styleBreak(lines, input, help) {
  for (const l of lines) {
    if (SPACED_DASH.test(l) && !/ \u2014 /.test(input)) return ["a spaced em dash", l];
    if (SPACED_EN.test(l) && !/ \u2013 /.test(input)) return ["a spaced en dash", l];
    if (MIDDOT.test(l) && !MIDDOT.test(input)) return ["a middot", l];
    if (!help && !/^\s*[\[{"]/.test(l)) {
      const c = l.match(CAPS_LABEL);
      if (c && !CAPS_OK.has(c[1]) && !input.includes(c[1])) return ["an all-caps label", l, "sentence case, acronyms as they are"];
    }
    if (help && FORMULA.test(l)) continue;
    for (const m of l.matchAll(SPACED_HYPHEN)) {
      // The words either side, without punctuation or JSON escapes, so an echo inside a JSON string still matches.
      const before = (l.slice(0, m.index).split(/\s+/).pop().match(/[\p{L}\p{N}\/._-]+$/u) || [""])[0];
      const after = (l.slice(m.index + 3).split(/\s+/)[0].match(/^[\p{L}\p{N}\/._-]+/u) || [""])[0].replace(/\.+$/, "");
      const quoted = (l.slice(0, m.index).match(/["\u201c\u201d]/g) || []).length % 2 === 1;   // inside a quote of the reader's copy
      const echo = quoted || input.includes(`${before} - ${after}`) || (help && /"[^"]* - [^"]*"/.test(l));
      if (!echo) return ["a spaced hyphen used as a dash", l];
    }
  }
  return null;
}
// toLocaleString(), toLocaleDateString(undefined, ...), localeCompare(b), new Intl.NumberFormat() and the like.
const NO_LOCALE = /\.toLocale(?:String|DateString|TimeString)\(\s*(?:\)|undefined\b)|\.localeCompare\([^,()]*(?:\([^()]*\))?[^,()]*\)|\bIntl\.[A-Za-z]+\(\s*(?:\)|undefined\b)/;

const args = process.argv.slice(2);
const update = args.includes("--update");
const only = args.flatMap((a, i) => (a === "--only" && args[i + 1] ? [args[i + 1]] : []));

// The same engine ids as the MCP servers (platform/mcp/server.mjs, mcp-worker/build.mjs).
const engines = [];
for (const s of listSkills(ROOT)) {
  for (const f of s.jsFiles) {
    const id = s.jsFiles.length === 1 ? s.slug : `${s.slug}:${basename(f, ".js")}`;
    engines.push({ id, file: join(s.resourcesDir, f) });
  }
}
const fixtureName = (id) => id.replace(/:/g, "__") + ".json";
const lines = (s) => {
  const out = String(s).replace(/\r\n/g, "\n").split("\n");
  if (out[out.length - 1] === "") out.pop();
  return out;
};

function run(engine, argv, locale) {
  const r = spawnSync(process.execPath, ["--require", CLOCK, engine.file, ...argv], {
    cwd: dirname(engine.file), env: locale ? { ...ENV, LANG: locale, LC_ALL: locale } : ENV, encoding: "utf8", timeout: 30_000, maxBuffer: 16 * 1024 * 1024,
  });
  if (r.error) return { exitCode: null, stdout: [], stderr: [`could not run: ${r.error.message}`] };
  return { exitCode: r.status, stdout: lines(r.stdout), stderr: lines(r.stderr) };
}

function firstDiff(want, got) {
  const n = Math.max(want.length, got.length);
  for (let i = 0; i < n; i++) {
    if (want[i] !== got[i]) return { line: i + 1, want: want[i], got: got[i] };
  }
  return null;
}

const show = (s) => (s === undefined ? "(no line)" : JSON.stringify(s.length > 160 ? s.slice(0, 160) + "…" : s));

let failed = 0, passedCases = 0, written = 0;
const problems = [];
const selected = only.length ? engines.filter((e) => only.includes(e.id)) : engines;
if (only.length && selected.length !== only.length) {
  const known = new Set(engines.map((e) => e.id));
  console.error(`Unknown engine id: ${only.filter((id) => !known.has(id)).join(", ")}`);
  process.exit(1);
}

// The stage block: the figures an engine reads a company's ARR band against, between "aaj:stage:begin" and
// "aaj:stage:end". Every engine that carries it must carry the same text, so a figure is corrected in one place
// and cannot drift between engines. The first engine found with a block is the one the others are compared with.
function stageBlock(src) {
  const m = /\/\* aaj:stage:begin[\s\S]*?\/\* aaj:stage:end \*\//.exec(src);
  return m ? m[0] : null;
}
const STAGE_BLOCK = (() => {
  for (const e of engines) {
    const text = stageBlock(readFileSync(e.file, "utf8"));
    if (text !== null) return { text, from: relative(ROOT, e.file) };
  }
  return { text: null, from: "" };
})();

// The fundraising metrics checkup works out nine figures, each with the formula of the engine that owns it. This runs
// three sheets through the checkup and through unit-economics, lifecycle-and-retention and saas-growth-efficiency, and
// returns a message for every figure that differs. So a formula changed in one of those engines cannot leave the
// checkup behind without this test saying so.
const CHECKUP = "fundraising-metrics-checkup";
function checkupParity() {
  const byId = Object.fromEntries(engines.map((e) => [e.id, e]));
  const need = [CHECKUP, "unit-economics", "lifecycle-and-retention", "saas-growth-efficiency"];
  const gone = need.filter((id) => !byId[id]);
  if (gone.length) return [`checkup parity: engine not found: ${gone.join(", ")}`];
  const out = [];
  const text = (id, cfg) => { const r = run(byId[id], [JSON.stringify(cfg)]); if (r.exitCode !== 0) out.push(`checkup parity: ${id} refused ${JSON.stringify(cfg)}: ${r.stderr[0] || ""}`); return r.stdout; };
  const json = (lines) => { const i = lines.indexOf("--- JSON ---"); try { return JSON.parse(lines.slice(i + 1).join("\n")); } catch { return {}; } };
  const num = (lines, label) => { const l = lines.find((x) => x.startsWith(label + ": ")); return l ? parseFloat(l.slice(label.length + 2).replace(/,/g, "").replace("\u2212", "-")) : null; };
  const same = (what, a, b, tol) => { if (a == null || b == null || Number.isNaN(a) || Number.isNaN(b) || Math.abs(a - b) > tol) out.push(`checkup parity: ${what} is ${a} in the checkup and ${b} in the engine that owns it`); };
  const sheets = [
    { arr: 4800000, arrYearAgo: 3000000, grossMarginPct: 75, expansionArr: 390000, contractionArr: 90000, churnedArr: 210000, arpaMonthly: 2000, churnMonthlyPct: 1.5, cac: 15000, segment: "smb",
      revenueQuarter: 1200000, revenuePriorQuarter: 1050000, smPriorQuarter: 700000, netBurnQuarter: 900000, cash: 6000000, profitMarginPct: -30, marginBasis: "ebitda", stage: "series-a" },
    { arr: 12400000, arrYearAgo: 9100000, grossMarginPct: 81, expansionArr: 1310000, contractionArr: 240000, churnedArr: 655000, arpaMonthly: 6400, churnMonthlyPct: 0.9, cac: 83000, segment: "mid-market",
      revenueQuarter: 3090000, revenuePriorQuarter: 2870000, smPriorQuarter: 1130000, netBurnQuarter: 1460000, cash: 13700000, profitMarginPct: -11, marginBasis: "fcf", stage: "series-b-plus" },
    { arr: 880000, arrYearAgo: 610000, grossMarginPct: 58, expansionArr: 21000, contractionArr: 33000, churnedArr: 97000, arpaMonthly: 310, churnMonthlyPct: 4.6, cac: 7300, segment: "enterprise",
      revenueQuarter: 221000, revenuePriorQuarter: 214000, smPriorQuarter: 163000, netBurnQuarter: 395000, cash: 905000, profitMarginPct: -140, marginBasis: "ebitda", stage: "seed" },
  ];
  for (const s of sheets) {
    const mine = text(CHECKUP, s);
    const ue = json(text("unit-economics", { arpaMonthly: s.arpaMonthly, grossMargin: s.grossMarginPct, churnMonthly: s.churnMonthlyPct, cac: s.cac, segment: s.segment === "mid-market" ? "midmarket" : s.segment }));
    const ret = json(text("lifecycle-and-retention", { period: "annual", startMRR: s.arrYearAgo, expansionMRR: s.expansionArr, contractionMRR: s.contractionArr, churnedMRR: s.churnedArr }));
    const ge = text("saas-growth-efficiency", { revenue: s.revenueQuarter, revenuePrior: s.revenuePriorQuarter, smPrior: s.smPriorQuarter, netBurn: s.netBurnQuarter, cash: s.cash, grossMargin: s.grossMarginPct / 100,
      arr: s.arr, arrYearAgo: s.arrYearAgo, profitMargin: s.profitMarginPct / 100, marginBasis: s.marginBasis, stage: s.stage });
    same("LTV:CAC", num(mine, "LTV:CAC"), ue.ltvCac, 0.051);
    same("CAC payback", num(mine, "CAC payback"), ue.cacPaybackMonths, 0.051);
    same("net revenue retention", num(mine, "Net revenue retention"), ret.nrrPct, 0.051);
    same("gross revenue retention", num(mine, "Gross revenue retention"), ret.grrPct, 0.051);
    for (const label of ["Magic number", "Burn multiple", "Rule of 40"]) same(label, num(mine, label), num(ge, label), 0.0051);
    const runway = (lines) => { const l = lines.find((x) => x.startsWith("Runway: ")); const m = l && /about ([\d.,]+) months/i.exec(l); return m ? parseFloat(m[1].replace(/,/g, "")) : null; };
    same("runway", runway(mine), runway(ge), 0.051);
  }
  return out;
}

// The checkup carries in two other engines' results (a market sizing and a cohort curve). This holds the hand-off
// to those engines: every verdict level the sizing can give has the sizing's own words in the checkup, and the
// checkup words a cohort result as the cohort engine's headline does.
function handoffParity() {
  const byId = Object.fromEntries(engines.map((e) => [e.id, e]));
  const gone = [CHECKUP, "market-sizing", "cohort-retention-curves"].filter((id) => !byId[id]);
  if (gone.length) return [`hand-off parity: engine not found: ${gone.join(", ")}`];
  const out = [];
  const mine = readFileSync(byId[CHECKUP].file, "utf8");
  const table = /var MARKET_VERDICTS = \{([^}]*)\}/.exec(mine);
  const words = Object.fromEntries([...(table ? table[1] : "").matchAll(/(\w+): '([^']+)'/g)].map((m) => [m[1], m[2]]));
  const sizing = [...readFileSync(byId["market-sizing"].file, "utf8").matchAll(/verdict = \{ level: '([^']+)', headline: '([^']+)'/g)];
  if (!sizing.length) out.push("hand-off parity: no verdict levels found in the market-sizing engine");
  for (const [, level, headline] of sizing) {
    if (words[level] !== headline.toLowerCase()) out.push(`hand-off parity: market-sizing's verdict "${level}" reads "${headline}" there and ${JSON.stringify(words[level])} in the checkup`);
  }
  for (const level of Object.keys(words)) if (!sizing.some((m) => m[1] === level)) out.push(`hand-off parity: the checkup accepts a market verdict "${level}" that market-sizing never gives`);
  // The cohort engine's demo headline, and the same result carried into the checkup.
  const demo = run(byId["cohort-retention-curves"], ["--demo"]).stdout;
  const head = demo.find((l) => l.startsWith("Result: "));
  const m = head && /^Result: Retention (levels off at about (\d+)% from (month|week|quarter) (\d+))$/.exec(head);
  if (!m) out.push(`hand-off parity: the cohort engine's demo headline is not the sentence the checkup carries in: ${JSON.stringify(head)}`);
  else {
    const r = run(byId[CHECKUP], [JSON.stringify({ arr: 4800000, arrYearAgo: 3000000, grossMarginPct: 75, cohortRetentionPct: Number(m[2]), cohortPeriod: Number(m[4]), cohortLevelsOff: true, cohortUnit: m[3] })]);
    if (!r.stdout.includes("  Customer retention " + m[1] + ".")) out.push(`hand-off parity: the checkup does not print the cohort engine's sentence "${m[1]}"`);
  }
  return out;
}

for (const engine of selected) {
  const path = join(FIXTURES, fixtureName(engine.id));
  const rel = relative(ROOT, path);
  if (!existsSync(path)) {
    if (update) {
      mkdirSync(FIXTURES, { recursive: true });
      const fx = { engine: engine.id, file: relative(ROOT, engine.file), cases: [{ name: "built-in worked example", source: "the engine's --demo", args: ["--demo"], ...run(engine, ["--demo"]) }] };
      writeFileSync(path, JSON.stringify(fx, null, 2) + "\n");
      written++;
      console.log(`created ${rel} (demo only): read it, and add a case with your own input`);
      continue;
    }
    failed++;
    problems.push(`${engine.id}: no golden fixture. Every engine needs one: run \`npm run test:golden -- --update --only ${engine.id}\`, read the output it records, and add a second case with a realistic input.`);
    continue;
  }

  let fx;
  try { fx = JSON.parse(readFileSync(path, "utf8")); } catch (e) {
    failed++; problems.push(`${engine.id}: ${rel} is not valid JSON (${e.message}).`); continue;
  }
  if (!Array.isArray(fx.cases) || !fx.cases.length) {
    failed++; problems.push(`${engine.id}: ${rel} has no cases.`); continue;
  }

  if (update) {
    fx.engine = engine.id;
    fx.file = relative(ROOT, engine.file);
    fx.cases = fx.cases.map((c) => ({ name: c.name, source: c.source, args: c.args, ...run(engine, c.args) }));
    writeFileSync(path, JSON.stringify(fx, null, 2) + "\n");
    written++;
    console.log(`recorded ${rel} (${fx.cases.length} case${fx.cases.length > 1 ? "s" : ""})`);
    continue;
  }

  const msgs = [];
  for (const c of fx.cases) {
    if (!Array.isArray(c.args)) { msgs.push(`  case "${c.name}": "args" must be an array of command-line arguments.`); continue; }
    const got = run(engine, c.args);
    const bad = [];
    if (got.exitCode !== c.exitCode) bad.push(`exit code ${got.exitCode}, expected ${c.exitCode}`);
    for (const stream of ["stdout", "stderr"]) {
      const d = firstDiff(c[stream] || [], got[stream]);
      if (d) bad.push(`${stream} differs at line ${d.line} (${(c[stream] || []).length} lines expected, ${got[stream].length} now)\n      expected ${show(d.want)}\n      got      ${show(d.got)}`);
    }
    if (!bad.length) {
      const other = run(engine, c.args, OTHER_LOCALE);
      for (const stream of ["stdout", "stderr"]) {
        const d = firstDiff(got[stream], other[stream]);
        if (d) bad.push(`${stream} changes with the machine's language (${OTHER_LOCALE}) at line ${d.line}\n      en_US ${show(d.want)}\n      other ${show(d.got)}`);
      }
    }
    {
      const broke = styleBreak([...got.stdout, ...got.stderr], c.args.map(String).join("\n"), false);
      if (broke) bad.push(`prints ${broke[0]} (house style: ${broke[2] || "a colon, a comma, parentheses or two sentences"})\n      ${show(broke[1])}`);
    }
    if (bad.length) msgs.push(`  case "${c.name}":\n    ${bad.join("\n    ")}`);
    else passedCases++;
  }
  {
    // Formatting or sorting that follows the machine's language (see the header).
    const src = readFileSync(engine.file, "utf8").split("\n");
    src.forEach((l, i) => {
      if (NO_LOCALE.test(l.replace(/\/\/.*$/, ""))) msgs.push(`  ${relative(ROOT, engine.file)}:${i + 1} formats or sorts without naming a locale: pass "en-US" (or "en" to localeCompare)\n      ${show(l.trim())}`);
    });
  }
  {
    // The stage block (see the header): the same text in every engine that carries it.
    const block = stageBlock(readFileSync(engine.file, "utf8"));
    if (block !== null && block !== STAGE_BLOCK.text) msgs.push(`  ${relative(ROOT, engine.file)} carries a stage block that differs from the one in ${STAGE_BLOCK.from}. The block between "aaj:stage:begin" and "aaj:stage:end" is one text: change it in every engine that has it.`);
  }
  if (engine.id === CHECKUP) {
    // The checkup's figures against the engines that own them (see the header).
    for (const m of checkupParity()) msgs.push(`  ${m}`);
    for (const m of handoffParity()) msgs.push(`  ${m}`);
  }
  {
    const help = run(engine, ["--help"]);
    const broke = styleBreak([...help.stdout, ...help.stderr], "", true);
    if (broke) msgs.push(`  --help prints ${broke[0]} (house style: ${broke[2] || "a colon, a comma, parentheses or two sentences"})\n      ${show(broke[1])}`);
  }
  if (msgs.length) {
    failed++;
    problems.push(`${engine.id}: output changed (${rel})\n${msgs.join("\n")}\n  If the change is intended, re-record with \`npm run test:golden -- --update --only ${engine.id}\` and explain it in the PR.`);
  }
}

// A fixture whose engine is gone (renamed or removed) is stale.
if (!only.length && existsSync(FIXTURES)) {
  const ids = new Set(engines.map((e) => fixtureName(e.id)));
  for (const f of readdirSync(FIXTURES).filter((f) => f.endsWith(".json")).sort()) {
    if (!ids.has(f)) { failed++; problems.push(`${f}: fixture for an engine that no longer exists. Delete it or rename it to the engine's id.`); }
  }
}

if (update) {
  console.log(`\n${written} fixture(s) written. Read the diff before committing.`);
  process.exit(0);
}
if (problems.length) {
  console.error(problems.map((p) => "FAIL " + p).join("\n\n"));
  console.error(`\n${failed} of ${selected.length} engines failed the golden check; ${passedCases} cases matched.`);
  process.exit(1);
}
console.log(`Golden outputs match: ${selected.length} engines, ${passedCases} cases.`);
