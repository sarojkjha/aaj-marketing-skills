// Fails when the catalog's own text breaks AAJ house style: a spaced em or en
// dash, a spaced hyphen used as a dash, a middot, or a label in capitals.
// Checks every SKILL.md, every markdown reference under skills/*/resources,
// and the repo's own guides. The plugin folder and docs/engines are copies of
// these, so they are covered by the build checks. Code blocks are checked for
// dashes and middots only: a minus sign in a formula is not a dash. Inline
// code, links and HTML tags are skipped, since they hold names and inputs.
//
// Usage: node platform/scripts/check-house-style.mjs
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = new URL("../../", import.meta.url).pathname;
const files = [];
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (name.endsWith(".md")) files.push(p);
  }
};
walk(join(ROOT, "skills"));
for (const f of ["README.md", "AUTHORING_GUIDE.md", "SKILL_TEMPLATE.md", "docs/install.md",
  "platform/DATA-MODEL.md", "platform/lovable-build-prompt.md", "platform/mcp/README.md",
  "platform/mcp-worker/README.md"]) {
  if (existsSync(join(ROOT, f))) files.push(join(ROOT, f));
}
if (existsSync(join(ROOT, "recipes"))) walk(join(ROOT, "recipes"));
if (existsSync(join(ROOT, "docs/releases"))) walk(join(ROOT, "docs/releases"));

// Acronyms and names that are written in capitals on purpose.
const ACRONYMS = new Set(`AAJ ABM ACV AEO AFINN AI AIDA AOV API ARPA ARPU ARR B2B B2C BANT BOFU BPC CAC CAN
CAPTCHA CDN CEO CFO CFR CLI CLS CMO CMS COO COPPA CPA CPC CPL CPM CRM CRO CSAT CSS CSV CTA CTR DOM DTC
EBITDA EDPB EEOC ESP ESSA FAB FAQ FDA FERPA FTC GDPR GEO GRR GTM HHS HIPAA HTML HTTP HTTPS ICP IIT INP
ISO JSON KDD KPI LCP LLM LLMS LTV MCP MDE MEDDIC MIT MMM MOFU MQL MRR NDA NIST NPS NRR OAI OIG PAA
PAS PDF PLG PMF PPC PQL PSA QBR README REL ROAS ROI ROSCA SAGEO SAM SDK SDR SEMATECH SEO SERP SKILL
SLA SMB SOC SOM SPA SPAM SQL SSO SSR SVG TAM TOFU URL USD UTC UTM WAF WAI WCAG YAML LICENSE
CONTRIBUTING JS JSX TS UI UX US EU UK OK ID IDs LD RPC GPT RSS XML DNS CTO VP SVP EVP OKR SELECT INSERT UPDATE DELETE PKCE TELECOMMUTE ESOMAR`.split(/\s+/));

const problems = [];
const say = (file, n, what, line) =>
  problems.push(`${relative(ROOT, file)}:${n}  ${what}: ${line.trim().slice(0, 110)}`);

for (const file of files) {
  const lines = readFileSync(file, "utf8").split("\n");
  let fence = false;
  lines.forEach((raw, i) => {
    const n = i + 1;
    if (/^\s*(```|~~~)/.test(raw)) { fence = !fence; return; }
    // Hide inline code, links, URLs and HTML tags.
    const line = raw
      .replace(/`[^`]*`/g, "x")
      .replace(/\]\([^)\s]*\)/g, "]")
      .replace(/https?:\/\/\S+/g, "x")
      .replace(/[\w./-]+\.(?:md|mjs|js|json|txt|sql|ts|tsx)\b/g, "x")
      .replace(/<[^>]+>/g, "")
      // a table cell holding only a dash is an empty cell, not punctuation
      .replace(/\|[ \t]*[\u2014\u2013-][ \t]*(?=\|)/g, "| x ");
    // Dashes and middots count inside inline code too: code spans here quote output and templates.
    const marks = raw
      .replace(/\]\([^)\s]*\)/g, "]")
      .replace(/https?:\/\/\S+/g, "x")
      .replace(/\|[ \t]*[\u2014\u2013-][ \t]*(?=\|)/g, "| x ");
    if (/\S[ \t]+[\u2014\u2013][ \t]+\S|\S[ \t]+[\u2014\u2013]$|^\s*[\u2014\u2013] /.test(marks)) say(file, n, "spaced dash", raw);
    if (/\u00b7/.test(marks)) say(file, n, "middot", raw);
    if (fence) return;
    // A spaced hyphen between words is a dash, unless it is a minus between numbers.
    const body = line.replace(/^\s*(?:>\s*)*(?:[-*+]|\d+\.)\s+/, "");
    for (const m of body.matchAll(/(\S)[ \t]+-[ \t]+(\S)/g)) {
      if (/[\d)%\]]/.test(m[1]) && /[\d(\[$]/.test(m[2])) continue;
      say(file, n, "spaced hyphen", raw);
      break;
    }
    // Capitals: a word of four or more capital letters, or two capitalised words in a row,
    // that is not an acronym. Engine verdicts are quoted in the sentence case the engines print.
    const words = [...body.matchAll(/\b[A-Z][A-Z'\u2019]{2,}\b(?:[ -][A-Z][A-Z'\u2019]+\b)*/g)].map((m) => m[0]);
    for (const w of words) {
      const parts = w.split(/[ -]/).map((p) => p.replace(/['\u2019].*$/, ""));
      const shouting = parts.filter((p) => !ACRONYMS.has(p));
      if (shouting.length && (parts.length > 1 || shouting.some((p) => p.length >= 4))) {
        say(file, n, `capitals (${w})`, raw);
        break;
      }
    }
  });
}

if (problems.length) {
  console.error(`House style: ${problems.length} line(s) to fix.`);
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`House style ok: ${files.length} files, no spaced dashes, middots or labels in capitals.`);
