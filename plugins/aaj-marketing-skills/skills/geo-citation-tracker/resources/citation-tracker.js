#!/usr/bin/env node
/**
 * AAJ geo-citation-tracker engine
 *
 * Measures whether a brand is actually being cited by AI answer engines, and
 * whether a change between two tracking runs is signal or noise.
 *
 * Modes:
 *   design   — how many prompts you need before a change is detectable
 *   readout  — score a completed run; compare against the prior run
 *   trend    — runs over time: presence, citation and share of voice per run,
 *              and whether each change is larger than run-to-run noise
 *   --demo   — run both modes on sample data, no arguments needed
 *   --help   — usage
 *
 * No dependencies. Node 18+.
 */

// --- AAJ arg normalisation ---------------------------------------------------
// Accept bare `demo` / `help` as aliases for `--demo` / `--help`. First-run
// friction: users type `node engine.js demo` and hit a JSON parse error.
// Only these two exact tokens are rewritten, so JSON payloads and named modes
// (design, readout, sample, segments, ...) pass through untouched.
process.argv = process.argv.map((a, i) =>
  i >= 2 && /^(demo|help)$/i.test(a) ? '--' + a.toLowerCase() : a
);
// Windows shells (PowerShell, cmd) can pass a JSON payload with its quotes
// backslash-escaped, i.e. {\"a\":1}. Undo that only when the payload opens that
// way, so JSON with legitimately escaped quotes inside strings is left alone.
process.argv = process.argv.map((a, i) =>
  i >= 2 && /^\s*[\[{]\s*\\"/.test(a) ? a.replace(/\\"/g, '"') : a
);
// -----------------------------------------------------------------------------


'use strict';

/* ─────────────────────────────  statistics  ───────────────────────────── */

// Abramowitz & Stegun 7.1.26 — max abs error ~1.5e-7
function erf(x) {
  const s = x < 0 ? -1 : 1;
  x = Math.abs(x);
  const a1 = 0.254829592, a2 = -0.284496736, a3 = 1.421413741;
  const a4 = -1.453152027, a5 = 1.061405429, p = 0.3275911;
  const t = 1 / (1 + p * x);
  const y = 1 - ((((a5 * t + a4) * t + a3) * t + a2) * t + a1) * t * Math.exp(-x * x);
  return s * y;
}

function normalCdf(z) {
  return 0.5 * (1 + erf(z / Math.SQRT2));
}

// Acklam's inverse normal CDF approximation — abs error < 1.15e-9
function normalQuantile(p) {
  if (p <= 0 || p >= 1) throw new RangeError('normalQuantile: p must be in (0,1)');
  const a = [-3.969683028665376e+01, 2.209460984245205e+02, -2.759285104469687e+02,
             1.383577518672690e+02, -3.066479806614716e+01, 2.506628277459239e+00];
  const b = [-5.447609879822406e+01, 1.615858368580409e+02, -1.556989798598866e+02,
             6.680131188771972e+01, -1.328068155288572e+01];
  const c = [-7.784894002430293e-03, -3.223964580411365e-01, -2.400758277161838e+00,
             -2.549732539343734e+00, 4.374664141464968e+00, 2.938163982698783e+00];
  const d = [7.784695709041462e-03, 3.224671290700398e-01, 2.445134137142996e+00,
             3.754408661907416e+00];
  const pl = 0.02425, ph = 1 - pl;
  let q, r;
  if (p < pl) {
    q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
           ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p > ph) {
    q = Math.sqrt(-2 * Math.log(1 - p));
    return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
            ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  q = p - 0.5; r = q * q;
  return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q /
         (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

/** Two-proportion z-test (two-sided). Returns z and p-value. */
function twoProportionTest(x1, n1, x2, n2) {
  if (n1 <= 0 || n2 <= 0) return { z: 0, p: 1, valid: false };
  const p1 = x1 / n1, p2 = x2 / n2;
  const pooled = (x1 + x2) / (n1 + n2);
  const se = Math.sqrt(pooled * (1 - pooled) * (1 / n1 + 1 / n2));
  if (se === 0) return { z: 0, p: 1, valid: false };
  const z = (p2 - p1) / se;
  return { z, p: 2 * (1 - normalCdf(Math.abs(z))), valid: true };
}

/** Prompts per arm needed to detect p1 → p2 at given alpha/power. */
function sampleSizePerArm(p1, p2, alpha, power) {
  const za = normalQuantile(1 - alpha / 2);
  const zb = normalQuantile(power);
  const num = Math.pow(za + zb, 2) * (p1 * (1 - p1) + p2 * (1 - p2));
  const den = Math.pow(p2 - p1, 2);
  return Math.ceil(num / den);
}

/** Smallest absolute change detectable at a given n, alpha, power. */
function minDetectableEffect(p, n, alpha, power) {
  const za = normalQuantile(1 - alpha / 2);
  const zb = normalQuantile(power);
  return (za + zb) * Math.sqrt(2 * p * (1 - p) / n);
}

/* ─────────────────────────────  helpers  ───────────────────────────── */

const pct = (x) => `${(x * 100).toFixed(1)}%`;
const pts = (x) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(1)} pts`;

function bar(value, width = 24) {
  const filled = Math.round(Math.max(0, Math.min(1, value)) * width);
  return '█'.repeat(filled) + '░'.repeat(width - filled);
}

function pad(s, n) { s = String(s); return s + ' '.repeat(Math.max(0, n - s.length)); }
function padL(s, n) { s = String(s); return ' '.repeat(Math.max(0, n - s.length)) + s; }

// A value as the message shows it: a field that was left out reads "nothing", not a programmer's word.
const shown = (v) => (v === undefined ? 'nothing' : JSON.stringify(v));

function die(msg) {
  console.error(`error: ${msg}\n\nRun with --help for usage, or --demo for a worked example.`);
  process.exit(1);
}

// alpha and power go into a normal quantile, so each must sit strictly between 0 and 1; engines is a count.
function readAlphaPower(cfg) {
  const alpha = cfg.alpha ?? 0.05;
  const power = cfg.power ?? 0.8;
  if (typeof alpha !== 'number' || !(alpha > 0 && alpha < 0.5)) die(`alpha must be a number above 0 and below 0.5, such as 0.05 (got ${shown(cfg.alpha)})`);
  if (typeof power !== 'number' || !(power > 0.5 && power < 1)) die(`power must be a number above 0.5 and below 1, such as 0.8 (got ${shown(cfg.power)})`);
  return { alpha, power };
}

/* ─────────────────────────────  design mode  ───────────────────────────── */

// More engines than this is a typing slip, not a plan: the total would be read by nobody.
const MAX_PROMPTS = 1e12;  // past this a prompt count is not a plan
const MAX_ENGINES = 50;

function design(cfg) {
  const p1 = cfg.baselinePresence;
  const lift = cfg.detectAbsoluteLift;
  const { alpha, power } = readAlphaPower(cfg);
  const engines = cfg.engines ?? 4;
  const cadence = cfg.cadence ?? 'monthly';
  if (!Number.isInteger(engines) || engines < 1 || engines > MAX_ENGINES) die(`engines must be a whole number of engines tracked, from 1 to ${MAX_ENGINES} (got ${shown(cfg.engines)})`);

  if (typeof p1 !== 'number' || p1 <= 0 || p1 >= 1) die('baselinePresence must be a proportion between 0 and 1');
  if (typeof lift !== 'number' || !(lift > 0 && lift < 1)) die(`detectAbsoluteLift must be a proportion above 0 and below 1: 0.15 for 15 points, not 15 (got ${shown(lift)})`);
  const p2 = Math.min(0.999, p1 + lift);

  const perArm = sampleSizePerArm(p1, p2, alpha, power);
  const perRun = perArm * engines;
  // A change too small to measure needs more prompts than anyone can run; past MAX_PROMPTS the
  // count is not printed as if it were a plan (AAJ engine audit, Dec 12, 2026).
  const tooMany = !(perArm <= MAX_PROMPTS);
  const count = (n) => tooMany ? 'more than ' + MAX_PROMPTS.toLocaleString('en-US') : n.toLocaleString('en-US');

  const out = [];
  out.push('GEO citation tracker: prompt set design');
  out.push('═'.repeat(60));
  out.push('');
  out.push(`Baseline presence rate      ${pct(p1)}`);
  out.push(`Change worth detecting      ${pts(lift)}  (→ ${pct(p2)})`);
  out.push(`Confidence / power          ${pct(1 - alpha)} / ${pct(power)}`);
  out.push(`Engines tracked             ${engines}`);
  out.push('');
  out.push('─'.repeat(60));
  out.push(`Prompts per engine, per run    ${count(perArm)}`);
  out.push(`Total queries per run          ${tooMany ? count(perRun) : count(perRun) + '   (' + count(perArm) + ' × ' + engines + ' engines)'}`);
  out.push('─'.repeat(60));
  out.push('');

  const commonSizes = [20, 30, 50, 75, 100];
  out.push('What you could detect at other prompt-set sizes:');
  out.push('');
  out.push(`  ${pad('prompts', 10)}${pad('smallest detectable change', 30)}`);
  for (const n of commonSizes) {
    const mde = minDetectableEffect(p1, n, alpha, power);
    const flag = n >= perArm ? '  ← sufficient' : '';
    out.push(`  ${pad(n, 10)}${pad(pts(mde).replace('+', ''), 30)}${flag}`);
  }
  out.push('');

  if (tooMany) {
    out.push('⚠  Viability warning');
    out.push('   A change this small cannot be measured with a prompt set. Choose a');
    out.push('   larger change worth detecting, or treat the runs as directional');
    out.push('   monitoring rather than measurement, and say so in the report.');
    out.push('');
  } else if (perArm > 100) {
    out.push('⚠  Viability warning');
    out.push(`   ${count(perArm)} prompts per engine is a heavy manual run. Either accept a`);
    out.push('   larger detectable change, track fewer engines, or treat this as');
    out.push('   directional monitoring rather than measurement, and say so in the report.');
    out.push('');
  }

  out.push(`Cadence: ${cadence}. Hold the prompt set fixed between runs: changing`);
  out.push('prompts changes the measurement, and the delta becomes uninterpretable.');
  return out.join('\n');
}

/* ─────────────────────────────  readout mode  ───────────────────────────── */

// One answer's row, checked before it is scored. Strict: a value of the wrong kind is refused,
// never guessed. "mentioned" and "cited" are read as yes or no; "rank" may be left out, null or 0
// for an answer that names the brand without a place in a list.
function checkRow(r, at) {
  if (!r || typeof r !== 'object' || Array.isArray(r)) die(`${at} must be an object such as { "prompt", "mentioned", "rank", "cited", "framing", "competitors" }`);
  if (r.rank !== undefined && r.rank !== null && (typeof r.rank !== 'number' || !Number.isFinite(r.rank) || r.rank < 0)) die(`${at}.rank must be a number, 1 or more, or left out (got ${shown(r.rank)})`);
  if (r.framing !== undefined && r.framing !== null && typeof r.framing !== 'string') die(`${at}.framing must be "recommended", "neutral" or "negative" (got ${shown(r.framing)})`);
  if (r.prompt !== undefined && r.prompt !== null && typeof r.prompt !== 'string') die(`${at}.prompt must be text (got ${shown(r.prompt)})`);
  if (r.competitors !== undefined && r.competitors !== null) {
    if (!Array.isArray(r.competitors)) die(`${at}.competitors must be a list of names, such as ["Rival A", "Rival B"] (got ${shown(r.competitors)})`);
    r.competitors.forEach((c, i) => { if (typeof c !== 'string' || !c.trim()) die(`${at}.competitors[${i}] must be a name (got ${shown(c)})`); });
  }
}

function scoreEngine(rows) {
  const n = rows.length;
  let mentioned = 0, cited = 0, visibility = 0;
  const framing = { recommended: 0, neutral: 0, negative: 0 };
  const competitorCounts = {};

  for (const r of rows) {
    if (r.mentioned) {
      mentioned++;
      const rank = Math.max(1, r.rank || 1);
      visibility += 1 / rank;
      const f = (r.framing || 'neutral').toLowerCase();
      if (framing[f] !== undefined) framing[f]++; else framing.neutral++;
    }
    if (r.cited) cited++;
    for (const c of (r.competitors || [])) {
      competitorCounts[c] = (competitorCounts[c] || 0) + 1;
    }
  }
  return {
    n, mentioned, cited,
    presenceRate: n ? mentioned / n : 0,
    citationRate: n ? cited / n : 0,
    visibility: n ? visibility / n : 0,
    framing, competitorCounts,
  };
}

function verdictFor(presence) {
  if (presence < 0.10) return 'INVISIBLE';
  if (presence < 0.30) return 'EMERGING';
  if (presence < 0.60) return 'ESTABLISHED';
  return 'DOMINANT';
}

function readout(cfg) {
  if (cfg.brand !== undefined && cfg.brand !== null && typeof cfg.brand !== 'string') die(`brand must be text (got ${shown(cfg.brand)})`);
  if (cfg.runDate !== undefined && cfg.runDate !== null && typeof cfg.runDate !== 'string') die(`runDate must be text, such as "2026-10-20" (got ${shown(cfg.runDate)})`);
  const brand = cfg.brand || 'Brand';
  const enginesIn = cfg.engines;
  if (!enginesIn || typeof enginesIn !== 'object' || Array.isArray(enginesIn)) die('readout needs an "engines" object mapping engine name → array of prompt results');

  const { alpha, power } = readAlphaPower(cfg);
  const perEngine = {};
  let totalN = 0, totalMentioned = 0, totalCited = 0, totalVis = 0;
  const allCompetitors = {};
  const framingTotal = { recommended: 0, neutral: 0, negative: 0 };

  for (const [name, rows] of Object.entries(enginesIn)) {
    if (!Array.isArray(rows)) die(`engines.${name} must be an array of prompt results`);
    rows.forEach((r, i) => checkRow(r, `engines.${name}[${i}]`));
    const s = scoreEngine(rows);
    perEngine[name] = s;
    totalN += s.n; totalMentioned += s.mentioned; totalCited += s.cited;
    totalVis += s.visibility * s.n;
    for (const k of Object.keys(framingTotal)) framingTotal[k] += s.framing[k];
    for (const [c, v] of Object.entries(s.competitorCounts)) {
      allCompetitors[c] = (allCompetitors[c] || 0) + v;
    }
  }

  const presence = totalN ? totalMentioned / totalN : 0;
  const citation = totalN ? totalCited / totalN : 0;
  const visibility = totalN ? totalVis / totalN : 0;
  const compTotal = Object.values(allCompetitors).reduce((a, b) => a + b, 0);
  const sov = (totalMentioned + compTotal) ? totalMentioned / (totalMentioned + compTotal) : 0;

  const out = [];
  out.push(`GEO citation tracker: readout: ${brand}${cfg.runDate ? `, ${cfg.runDate}` : ''}`);
  out.push('═'.repeat(60));
  out.push('');
  out.push(`Verdict   ${sentenceCase(verdictFor(presence))}`);
  out.push('');
  out.push(`  Presence rate     ${padL(pct(presence), 7)}  ${bar(presence)}   named in ${totalMentioned}/${totalN} answers`);
  out.push(`  Citation rate     ${padL(pct(citation), 7)}  ${bar(citation)}   own domain sourced in ${totalCited}/${totalN}`);
  out.push(`  Visibility score  ${padL((visibility * 100).toFixed(1), 7)}  ${bar(visibility)}   rank-weighted`);
  out.push(`  Share of voice    ${padL(pct(sov), 7)}  ${bar(sov)}   vs ${Object.keys(allCompetitors).length} tracked competitors`);
  out.push('');

  // Per-engine table
  out.push('By engine');
  out.push(`  ${pad('engine', 14)}${padL('n', 5)}${padL('presence', 11)}${padL('citation', 11)}${padL('visibility', 12)}`);
  for (const [name, s] of Object.entries(perEngine)) {
    out.push(`  ${pad(name, 14)}${padL(s.n, 5)}${padL(pct(s.presenceRate), 11)}${padL(pct(s.citationRate), 11)}${padL((s.visibility * 100).toFixed(1), 12)}`);
  }
  out.push('');

  // Competitive leaderboard
  const board = [[brand, totalMentioned], ...Object.entries(allCompetitors)]
    .sort((a, b) => b[1] - a[1]);
  out.push('Share of voice');
  const boardTotal = board.reduce((a, b) => a + b[1], 0) || 1;
  for (const [name, count] of board) {
    const share = count / boardTotal;
    const marker = name === brand ? '▸' : ' ';
    out.push(`  ${marker} ${pad(name, 22)}${padL(pct(share), 8)}  ${bar(share, 18)}`);
  }
  out.push('');

  // Framing
  if (totalMentioned > 0) {
    out.push('Framing (of answers where mentioned)');
    out.push(`  recommended ${framingTotal.recommended}   neutral ${framingTotal.neutral}   negative ${framingTotal.negative}`);
    out.push('');
  }

  // Movement vs prior run
  const prior = cfg.prior;
  const mdeRaw = totalN ? minDetectableEffect(presence || 0.01, totalN, alpha, power) : 0;
  const mde = mdeRaw;
  const mdeText = mdeRaw >= 1
    ? 'larger than the entire 0-100% scale: this prompt set cannot detect any change at all'
    : `${(mdeRaw * 100).toFixed(1)} pts`;
  out.push('Movement');
  if (prior && typeof prior.mentioned === 'number' && typeof prior.prompts === 'number') {
    const priorPresence = prior.prompts ? prior.mentioned / prior.prompts : 0;
    const delta = presence - priorPresence;
    const test = twoProportionTest(prior.mentioned, prior.prompts, totalMentioned, totalN);
    out.push(`  Presence  ${pct(priorPresence)} → ${pct(presence)}   ${pts(delta)}   p = ${test.p.toFixed(3)}`);
    if (test.p < alpha) {
      out.push(`  → Real movement. The change is larger than run-to-run noise (p < ${alpha}).`);
    } else {
      out.push('  → Not distinguishable from noise. Do not report this as a result.');
      out.push(`     At n = ${totalN}, the smallest change you could reliably detect is ${mdeText}.`);
    }
    if (typeof prior.cited === 'number') {
      const priorCite = prior.prompts ? prior.cited / prior.prompts : 0;
      const ct = twoProportionTest(prior.cited, prior.prompts, totalCited, totalN);
      out.push(`  Citation  ${pct(priorCite)} → ${pct(citation)}   ${pts(citation - priorCite)}   p = ${ct.p.toFixed(3)}`);
    }
  } else {
    out.push('  No prior run supplied: this run is the baseline.');
    out.push(`  At n = ${totalN}, the smallest change a future run could reliably detect`);
    out.push(mdeRaw >= 1 ? `  is ${mdeText}.` : `  is ${mdeText}. Anything smaller than that is noise.`);
  }
  out.push('');

  // Diagnosis
  out.push('What this means');
  if (presence < 0.10) {
    out.push('  Effectively absent from AI answers on your own category prompts.');
    out.push('  → Check rendering first with seo-geo-aeo-audit. On a client-side-rendered');
    out.push('     site, no amount of content work moves this number.');
  } else if (presence >= 0.15 && citation < presence / 3) {
    out.push('  Mentioned but not sourced. Engines know the brand and describe it from');
    out.push('  their own priors: they are not reading and linking your pages. This is a');
    out.push('  content-extractability problem, not an awareness problem.');
    out.push('  → Run geo-content-optimization on the pages that should be the source.');
  } else if (framingTotal.negative > framingTotal.recommended) {
    out.push('  Present, but framed unfavourably more often than favourably. Volume work');
    out.push('  will amplify the wrong message.');
    out.push('  → Positioning problem. Run positioning-statement before more content.');
  } else if (sov < 0.20 && Object.keys(allCompetitors).length > 0) {
    out.push('  Visible, but losing the category. Competitors are cited far more often on');
    out.push('  the same prompts.');
    out.push('  → Look at which specific prompts they win and what those source pages do.');
  } else {
    out.push('  Position is holding. Keep the prompt set fixed and re-run on cadence.');
  }
  return out.join('\n');
}

/* ─────────────────────────────  trend mode  ───────────────────────────── */

const MAX_RUNS = 60;

function isIsoDate(d) {
  if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const t = new Date(d + 'T00:00:00Z');
  return !isNaN(t) && t.toISOString().slice(0, 10) === d;
}
const wholeAtLeast = (v, lo) => Number.isInteger(v) && v >= lo;

// Checks the runs and returns them sorted by date. Strict: a bad run is refused, never guessed.
function checkRuns(runs) {
  if (!Array.isArray(runs)) die('trend needs "runs": an array of runs, each { "date", "prompts", "mentioned" }, with "cited" and "rivalMentions" optional');
  if (runs.length < 2) die(`trend needs at least 2 runs (got ${runs.length})`);
  if (runs.length > MAX_RUNS) die(`trend takes at most ${MAX_RUNS} runs (got ${runs.length}); keep the most recent`);
  const seen = new Set();
  runs.forEach((r, i) => {
    const at = `runs[${i}]`;
    if (!r || typeof r !== 'object' || Array.isArray(r)) die(`${at} must be an object`);
    const extra = Object.keys(r).filter((k) => !['date', 'prompts', 'mentioned', 'cited', 'rivalMentions', 'label'].includes(k));
    if (extra.length) die(`${at} has an unrecognised field ${JSON.stringify(extra[0])}; expected date, prompts, mentioned, cited, rivalMentions, label`);
    if (!isIsoDate(r.date)) die(`${at}.date must be a real date as YYYY-MM-DD (got ${shown(r.date)})`);
    if (seen.has(r.date)) die(`two runs share the date ${r.date}; merge them or give each its own date`);
    seen.add(r.date);
    if (!wholeAtLeast(r.prompts, 1)) die(`${at}.prompts must be a whole number of answers read, 1 or more (prompts x engines; got ${shown(r.prompts)})`);
    if (!wholeAtLeast(r.mentioned, 0) || r.mentioned > r.prompts) die(`${at}.mentioned must be a whole number from 0 to ${r.prompts} (got ${shown(r.mentioned)})`);
    if (r.cited !== undefined && (!wholeAtLeast(r.cited, 0) || r.cited > r.prompts)) die(`${at}.cited must be a whole number from 0 to ${r.prompts} (got ${shown(r.cited)})`);
    if (r.rivalMentions !== undefined && !wholeAtLeast(r.rivalMentions, 0)) die(`${at}.rivalMentions must be a whole number, 0 or more (got ${shown(r.rivalMentions)})`);
    if (r.label !== undefined && (typeof r.label !== 'string' || r.label.length > 80)) die(`${at}.label must be text of 80 characters or fewer`);
  });
  return runs.slice().sort((a, b) => (a.date < b.date ? -1 : 1));
}

// Runs in date order -> one row per run, each change tested against the run before it,
// and the first run tested against the last. Share of voice is described, not tested:
// the names in one answer are not independent of each other.
function trendData(sorted, alpha) {
  const rows = sorted.map((r, i) => {
    const presence = r.mentioned / r.prompts;
    const citation = r.cited === undefined ? null : r.cited / r.prompts;
    const sov = r.rivalMentions === undefined || r.mentioned + r.rivalMentions === 0 ? null : r.mentioned / (r.mentioned + r.rivalMentions);
    let change = null;
    if (i > 0) {
      const prev = sorted[i - 1];
      const t = twoProportionTest(prev.mentioned, prev.prompts, r.mentioned, r.prompts);
      change = { delta: presence - prev.mentioned / prev.prompts, p: t.p, real: t.valid && t.p < alpha };
    }
    return { date: r.date, label: r.label || '', prompts: r.prompts, mentioned: r.mentioned, presence, citation, sov, change };
  });
  const a = sorted[0], b = sorted[sorted.length - 1];
  const t = twoProportionTest(a.mentioned, a.prompts, b.mentioned, b.prompts);
  const first = rows[0], last = rows[rows.length - 1];
  const overall = { delta: last.presence - first.presence, p: t.p, real: t.valid && t.p < alpha,
    sovDelta: first.sov !== null && last.sov !== null ? last.sov - first.sov : null,
    citationDelta: first.citation !== null && last.citation !== null ? last.citation - first.citation : null };
  const realSteps = rows.filter((r) => r.change && r.change.real).length;
  const sizeChanged = sorted.some((r) => r.prompts !== a.prompts);
  return { rows, overall, realSteps, sizeChanged };
}

const pText = (p) => (p < 0.001 ? 'p < 0.001' : `p = ${p.toFixed(3)}`);

function trend(cfg) {
  if (cfg.brand !== undefined && cfg.brand !== null && typeof cfg.brand !== 'string') die(`brand must be text (got ${shown(cfg.brand)})`);
  const brand = cfg.brand || 'Brand';
  const { alpha, power } = readAlphaPower(cfg);
  const sorted = checkRuns(cfg.runs);
  const d = trendData(sorted, alpha);
  const out = [];
  const hasCite = d.rows.some((r) => r.citation !== null), hasSov = d.rows.some((r) => r.sov !== null);
  const dash = (x) => (x === null ? '-' : pct(x));
  out.push(`GEO citation tracker: trend for ${brand}, ${d.rows.length} runs`);
  out.push('');
  out.push(`  ${pad('Run', 12)}${padL('Answers', 8)}${padL('Presence', 10)}${hasCite ? padL('Citation', 10) : ''}${hasSov ? padL('Share of voice', 16) : ''}   Change in presence`);
  for (const r of d.rows) {
    const ch = r.change ? `${pts(r.change.delta)}, ${pText(r.change.p)}, ${r.change.real ? 'real' : 'noise'}` : 'first run';
    out.push(`  ${pad(r.date, 12)}${padL(r.prompts, 8)}${padL(pct(r.presence), 10)}${hasCite ? padL(dash(r.citation), 10) : ''}${hasSov ? padL(dash(r.sov), 16) : ''}   ${ch}${r.label ? `  (${r.label})` : ''}`);
  }
  out.push('');
  const first = d.rows[0], last = d.rows[d.rows.length - 1];
  out.push(`First to last run: presence ${pct(first.presence)} to ${pct(last.presence)}, ${pts(d.overall.delta)}, ${pText(d.overall.p)}.`);
  out.push(d.overall.real
    ? `  Real movement: the change is larger than run-to-run noise (p < ${alpha}).`
    : '  Not distinguishable from noise. Do not report this as a result.');
  out.push(`  ${d.realSteps} of ${d.rows.length - 1} run-to-run changes are larger than noise.`);
  if (d.overall.citationDelta !== null) out.push(`  Citation ${pct(first.citation)} to ${pct(last.citation)}, ${pts(d.overall.citationDelta)}.`);
  if (d.overall.sovDelta !== null) out.push(`  Share of voice ${pct(first.sov)} to ${pct(last.sov)}, ${pts(d.overall.sovDelta)}. Described, not tested: the names in one answer are not independent.`);
  const mde = minDetectableEffect(Math.min(0.99, Math.max(0.01, last.presence)), last.prompts, alpha, power);
  out.push('');
  out.push(mde >= 1
    ? `At ${last.prompts} answers a run, no change in presence can be told apart from noise. Ask more prompts.`
    : `At ${last.prompts} answers a run, the smallest change in presence a next run could reliably show is ${(mde * 100).toFixed(1)} pts.`);
  if (d.sizeChanged) out.push('The number of answers changed between runs. Hold the prompt set and the engines fixed, so each run measures the same thing.');
  return out.join('\n');
}

/* ─────────────────────────────  CLI  ───────────────────────────── */

const HELP = `
AAJ geo-citation-tracker engine

  node citation-tracker.js design  '<json>'
  node citation-tracker.js readout '<json>'
  node citation-tracker.js trend   '<json>'
  node citation-tracker.js '<json>'           # mode from the shape: "baselinePresence" = design, "engines" object = readout, "runs" array = trend
  node citation-tracker.js --demo
  node citation-tracker.js --help

Design: how many prompts before a change is detectable
  {
    "baselinePresence": 0.30,      // current % of answers naming the brand
    "detectAbsoluteLift": 0.15,    // change worth detecting, in absolute points
    "engines": 4,                  // engines tracked (default 4)
    "alpha": 0.05,                 // default 0.05
    "power": 0.80,                 // default 0.80
    "cadence": "monthly"
  }

Readout: score a completed run
  {
    "brand": "Example Co.",
    "runDate": "2026-07-24",
    "engines": {
      "chatgpt": [
        { "prompt": "best X for Y",
          "mentioned": true,       // brand named anywhere in the answer
          "rank": 2,               // order among named brands (1 = first)
          "cited": true,           // brand's OWN domain linked as a source
          "framing": "recommended",// recommended | neutral | negative
          "competitors": ["Rival A", "Rival B"] }
      ],
      "perplexity": [ ... ]
    },
    "prior": { "mentioned": 10, "cited": 4, "prompts": 40 }   // optional
  }

Trend: runs over time (2 to 60 runs, any order; sorted by date)
  {
    "brand": "Example Co.",
    "runs": [
      { "date": "2026-08-01", "prompts": 40, "mentioned": 9, "cited": 2, "rivalMentions": 41 },
      { "date": "2026-09-01", "prompts": 40, "mentioned": 14, "cited": 4, "rivalMentions": 38, "label": "after the comparison pages" }
    ]
  }
  prompts = answers read in that run (prompts x engines). cited and rivalMentions
  are optional. Each change in presence is tested against the run before it.

Presence and citation are different metrics and the gap between them is the
finding. Being described from an engine's priors is not the same as having
your page read and sourced.
`;

const DEMO_DESIGN = {
  baselinePresence: 0.30,
  detectAbsoluteLift: 0.15,
  engines: 4,
  cadence: 'monthly',
};

function demoRow(mentioned, rank, cited, framing, competitors) {
  return { mentioned, rank, cited, framing, competitors };
}

const DEMO_READOUT = {
  brand: 'Brightlane',
  runDate: '2026-07-24',
  engines: {
    chatgpt: [
      demoRow(true, 2, false, 'recommended', ['Userflow', 'Appcues']),
      demoRow(true, 4, false, 'neutral', ['Userflow', 'Appcues', 'Chameleon']),
      demoRow(false, 0, false, null, ['Userflow', 'Appcues']),
      demoRow(false, 0, false, null, ['Appcues']),
      demoRow(true, 1, true, 'recommended', ['Chameleon']),
      demoRow(false, 0, false, null, ['Userflow', 'Chameleon']),
      demoRow(false, 0, false, null, ['Userflow']),
      demoRow(true, 3, false, 'neutral', ['Userflow', 'Appcues']),
      demoRow(false, 0, false, null, ['Appcues', 'Chameleon']),
      demoRow(false, 0, false, null, ['Userflow']),
    ],
    perplexity: [
      demoRow(true, 1, true, 'recommended', ['Appcues']),
      demoRow(true, 3, false, 'neutral', ['Userflow', 'Appcues']),
      demoRow(false, 0, false, null, ['Userflow', 'Chameleon']),
      demoRow(true, 2, false, 'neutral', ['Userflow']),
      demoRow(false, 0, false, null, ['Appcues', 'Userflow']),
      demoRow(false, 0, false, null, ['Chameleon']),
      demoRow(true, 4, false, 'negative', ['Userflow', 'Appcues', 'Chameleon']),
      demoRow(false, 0, false, null, ['Userflow']),
      demoRow(false, 0, false, null, ['Appcues']),
      demoRow(false, 0, false, null, ['Userflow', 'Appcues']),
    ],
    claude: [
      demoRow(true, 2, false, 'neutral', ['Userflow']),
      demoRow(false, 0, false, null, ['Appcues', 'Userflow']),
      demoRow(false, 0, false, null, ['Userflow']),
      demoRow(true, 3, false, 'neutral', ['Appcues', 'Chameleon']),
      demoRow(false, 0, false, null, ['Userflow', 'Appcues']),
      demoRow(false, 0, false, null, ['Chameleon']),
      demoRow(false, 0, false, null, ['Userflow']),
      demoRow(true, 1, false, 'recommended', []),
      demoRow(false, 0, false, null, ['Appcues']),
      demoRow(false, 0, false, null, ['Userflow', 'Appcues']),
    ],
    ai_overviews: [
      demoRow(false, 0, false, null, ['Userflow', 'Appcues']),
      demoRow(false, 0, false, null, ['Appcues']),
      demoRow(true, 4, false, 'neutral', ['Userflow', 'Appcues', 'Chameleon']),
      demoRow(false, 0, false, null, ['Userflow']),
      demoRow(false, 0, false, null, ['Chameleon', 'Appcues']),
      demoRow(false, 0, false, null, ['Userflow']),
      demoRow(false, 0, false, null, ['Appcues']),
      demoRow(false, 0, false, null, ['Userflow', 'Chameleon']),
      demoRow(true, 3, false, 'neutral', ['Userflow']),
      demoRow(false, 0, false, null, ['Appcues']),
    ],
  },
  prior: { mentioned: 11, cited: 2, prompts: 40 },
};

const DEMO_TREND = {
  brand: 'Brightlane',
  runs: [
    { date: '2026-05-24', prompts: 40, mentioned: 8, cited: 1, rivalMentions: 52 },
    { date: '2026-06-24', prompts: 40, mentioned: 11, cited: 2, rivalMentions: 50 },
    { date: '2026-07-24', prompts: 40, mentioned: 16, cited: 3, rivalMentions: 45, label: 'after the comparison pages' },
  ],
};

function main() {
  const argv = process.argv.slice(2);

  if (argv.length === 0 || argv.includes('--help') || argv.includes('-h')) {
    console.log(HELP.trim());
    return;
  }

  if (argv.includes('--demo')) {
    console.log('▸ Demo 1: design mode\n');
    console.log(design(DEMO_DESIGN));
    console.log('\n\n▸ Demo 2: readout mode\n');
    console.log(readout(DEMO_READOUT));
    console.log('\n\n▸ Demo 3: trend mode\n');
    console.log(trend(DEMO_TREND));
    console.log('\n(Demo data. Replace with a real logged run.)');
    return;
  }

  let mode = argv[0];
  let raw = argv[1];
  let cfg;

  // One JSON argument with no mode word: route by its shape. This is how the
  // hosted MCP server calls every engine. "baselinePresence" means design; an
  // "engines" object of logged answers means readout. An explicit "mode" wins.
  if (raw === undefined && /^\s*\{/.test(mode)) {
    raw = mode;
    try { cfg = JSON.parse(raw); }
    catch (e) { die(`could not parse JSON: ${e.message}`); }
    strictShapes(cfg, shapeRules());
    strictLimits(cfg, limitRules());
    mode = typeof cfg.mode === 'string' ? cfg.mode
      : cfg.baselinePresence !== undefined ? 'design'
      : cfg.engines && typeof cfg.engines === 'object' && !Array.isArray(cfg.engines) ? 'readout'
      : Array.isArray(cfg.runs) ? 'trend'
      : null;
    if (!mode) die('a JSON config needs "baselinePresence" (to design a prompt set), an "engines" object of logged answers (to read out a run) or a "runs" array (for a trend), or a "mode" field of "design", "readout" or "trend".');
  }

  if (!raw) die(`mode "${mode}" needs a JSON argument. Try --demo to see the shape.`);

  if (cfg === undefined) {
    try {
      cfg = JSON.parse(raw);
    } catch (e) {
      die(`could not parse JSON: ${e.message}`);
    }
    strictShapes(cfg, shapeRules());
    strictLimits(cfg, limitRules());
  }

  if (mode === 'design') console.log(design(cfg));
  else if (mode === 'readout') console.log(readout(cfg));
  else if (mode === 'trend') console.log(trend(cfg));
  else die(`unknown mode "${mode}". Use design, readout, trend, --demo, or --help.`);
}

// Strict shapes (AAJ engine audit, Dec 11, 2026). Before the engine reads its input, the input must be
// an object, and every list, object, number and piece of text named in shapeRules() is checked: a list
// is a list, an item in a list is never null, an object is never a list, and text is text. Anything else
// is refused by name, never crashed on or printed as [object Object]. A field left out, null or ""
// keeps its documented meaning: it is read as left out. "list[]" is each item of a list, counted
// from 1 in a refusal; "*" is each key of an object. An engine that reports its own errors passes fail.
function shapeRules() {
  return [
    ['cadence', 'text']
  ];
}
function strictShapes(cfg, rules, fail) {
  var WANT = { list: 'a list [...]', object: 'an object {...}', text: 'text', number: 'a number' };
  function got(v) { return v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : typeof v === 'string' ? 'text' : typeof v === 'number' ? 'a number' : String(v); }
  function fits(v, kind) {
    if (kind === 'list') return Array.isArray(v);
    if (kind === 'object') return v !== null && typeof v === 'object' && !Array.isArray(v);
    if (kind === 'number') return typeof v === 'number' && isFinite(v);
    return typeof v === 'string';
  }
  function refuse(at, kind, v) {
    var msg = 'error: ' + (at ? '"' + at + '"' : 'The input') + ' must be ' + WANT[kind] + ' (got ' + got(v) + ').\n\nRun --help for the input shape.';
    if (fail) fail(msg);
    console.error(msg);
    process.exit(1);
  }
  if (!fits(cfg, 'object')) refuse('', 'object', cfg);
  rules.forEach(function (r) {
    var parts = r[0].split('.'), kind = r[1];
    (function walk(o, i, where) {
      var m = parts[i].match(/^(.*?)((?:\[\])*)$/), key = m[1], depth = m[2].length / 2, last = i === parts.length - 1;
      (key === '*' ? Object.keys(o) : [key]).forEach(function (k) {
        var v = o[k];
        if (!depth) {
          // left out, null or "": the engine reads it as left out
          if (v == null || v === '') { if (last && Object.prototype.hasOwnProperty.call(o, k)) delete o[k]; return; }
          if (!last) { if (fits(v, 'object')) walk(v, i + 1, where + k + '.'); return; }
          if (!fits(v, kind)) refuse(where + k, kind, v);
          return;
        }
        (function items(list, d, at) {
          if (!Array.isArray(list)) return;
          list.forEach(function (x, j) {
            var item = at + '[' + (j + 1) + ']';
            if (d > 1) { if (Array.isArray(x)) items(x, d - 1, item); else refuse(item, 'list', x); return; }
            if (last) { if (!fits(x, kind)) refuse(item, kind, x); }
            else if (fits(x, 'object')) walk(x, i + 1, item + '.');
            else refuse(item, 'object', x);
          });
        })(v, depth, where + k);
      });
    })(cfg, 0, '');
  });
  return cfg;
}


// A verdict or label in sentence case, as house style has it: "not-viable", "NOT VIABLE" and
// "NOT VIABLE (pilot)" read "Not viable", "Not viable" and "Not viable (pilot)". Ordinary text keeps its acronyms.
function sentenceCase(s) {
  s = String(s);
  if (/[A-Z]/.test(s) && s === s.toUpperCase()) s = s.toLowerCase();
  else s = s.replace(/^[A-Z][A-Z'\u2019 -]*[A-Z](?=$| \(|:)/, (m) => m.toLowerCase());
  if (/^[a-z]+(?:-[a-z]+)+$/.test(s)) s = s.replace(/-/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}
// Number limits (AAJ engine audit, Dec 12, 2026). No number in the input may be larger than
// 1,000,000,000,000, or smaller than minus that: past it the arithmetic is not readable. A count
// named in limitRules().whole must be a whole number, and a field in limitRules().caps has its own
// limit. Anything else is refused by name. "list[]" is each item of a list; "*" is each key.
function limitRules() {
  return { whole: ['runs[].prompts', 'runs[].cited', 'runs[].mentioned', 'runs[].rivalMentions'] };
}
function strictLimits(cfg, rules, fail) {
  var MAX = 1e12, whole = {}, caps = {}, skip = {};
  (rules.whole || []).forEach(function (p) { whole[p] = true; });
  (rules.caps || []).forEach(function (c) { caps[c[0]] = c; });
  (rules.skip || []).forEach(function (p) { skip[p] = true; });
  function named(set, rule) { return set[rule] || set[rule.replace(/[^.\[\]]+$/, '*')]; }
  function refuse(msg) {
    msg = 'error: ' + msg + '\n\nRun --help for the input shape.';
    if (fail) fail(msg);
    console.error(msg);
    process.exit(1);
  }
  (function walk(v, rule, at) {
    if (typeof v === 'number') {
      if (named(skip, rule)) return;
      if (v > MAX) refuse('"' + at + '" is larger than this engine takes: at most 1,000,000,000,000 (got ' + JSON.stringify(v) + ').');
      if (v < -MAX) refuse('"' + at + '" is below what this engine takes: at least -1,000,000,000,000 (got ' + JSON.stringify(v) + ').');
      var c = named(caps, rule);
      if (c && v > c[1]) refuse('"' + at + '" must be ' + c[2] + ' (got ' + JSON.stringify(v) + ').');
      if (named(whole, rule) && v !== Math.floor(v)) refuse('"' + at + '" must be a whole number (got ' + JSON.stringify(v) + ').');
      return;
    }
    if (Array.isArray(v)) { v.forEach(function (x, j) { walk(x, rule + '[]', at + '[' + (j + 1) + ']'); }); return; }
    if (v && typeof v === 'object') Object.keys(v).forEach(function (k) { walk(v[k], rule ? rule + '.' + k : k, at ? at + '.' + k : k); });
  })(cfg, '', '');
  return cfg;
}

if (require.main === module) main();

module.exports = {
  design, readout, trend, trendData, checkRuns, isIsoDate, MAX_RUNS, scoreEngine, verdictFor,
  twoProportionTest, sampleSizePerArm, minDetectableEffect,
  normalCdf, normalQuantile,
};
