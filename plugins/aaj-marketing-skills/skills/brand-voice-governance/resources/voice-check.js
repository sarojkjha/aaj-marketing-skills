#!/usr/bin/env node
/**
 * AAJ brand-voice-governance engine
 *
 * Checks a piece of content against a brand's DEFINED voice — the do/don't list,
 * banned words, and reading-level ceiling captured in .agents/product-marketing.md
 * — block by block, and emits a pass/revise verdict plus an audit trail.
 *
 * This is NOT a general copy-quality scorer (that's aaj-copywriting/copy-scorer.js).
 * It answers one narrow question: does THIS content conform to THIS brand's
 * stated rules? A brand whose voice is "playful" and a brand whose voice is
 * "clinical" get opposite verdicts on the same sentence.
 *
 * Modes:
 *   check    — score content against a voice profile, block by block
 *   profile  — extract a checkable profile from a brand-context brief
 *   --demo   — run both on sample data, no arguments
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

/* aaj:core:begin - the voice check. The free Brand Voice Checker on aajconsult.com
   embeds this block verbatim; the site's verify script checks it byte for byte. */

// Input problems throw; the CLI prints them, the browser tool shows them.
function fail(msg) {
  const e = new Error(msg);
  e.isInputError = true;
  throw e;
}

/* ─────────────────────────────  text utils  ───────────────────────────── */

function splitBlocks(text) {
  // A "block" is a paragraph, list item, or heading — the unit an editor fixes.
  return text
    .split(/\n\s*\n/)
    .map((b) => b.trim())
    .filter(Boolean)
    .flatMap((b) => {
      // split a run of list items / headings into individual blocks
      const lines = b.split('\n').map((l) => l.trim()).filter(Boolean);
      const allListish = lines.length > 1 && lines.every((l) => /^([-*#]|\d+\.)/.test(l));
      return allListish ? lines : [b];
    });
}

function sentences(text) {
  return text.replace(/\s+/g, ' ').match(/[^.!?]+[.!?]*/g) || [];
}

function words(text) {
  return (text.toLowerCase().match(/[a-z0-9']+/g) || []);
}

function syllables(word) {
  word = word.toLowerCase().replace(/[^a-z]/g, '');
  if (word.length <= 3) return 1;
  word = word.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').replace(/^y/, '');
  const m = word.match(/[aeiouy]{1,2}/g);
  return m ? m.length : 1;
}

// Flesch–Kincaid grade level
function gradeLevel(text) {
  const sents = sentences(text);
  const wds = words(text);
  if (!sents.length || !wds.length) return 0;
  const syl = wds.reduce((a, w) => a + syllables(w), 0);
  // The formula goes below zero on very short, simple text; a grade below 0 means nothing, so floor it.
  return Math.max(0, 0.39 * (wds.length / sents.length) + 11.8 * (syl / wds.length) - 15.59);
}

/* ─────────────────────────────  matchers  ───────────────────────────── */

// Spans inside quotation marks: a word quoted is usually being discussed, not used.
// Each mark closes only with its own partner. A straight single quote counts only
// when no letter or digit touches it on the outside, so the apostrophe in "it's"
// never opens a quote. (No lookbehind: older Safari can't run it.)
function quotedRanges(text) {
  const out = [];
  const pairs = [/"[^"\n]{0,120}?"/g, /\u201c[^\u201d\n]{0,120}?\u201d/g, /\u2018[^\u2019\n]{0,120}?\u2019/g];
  for (const re of pairs) {
    let m;
    while ((m = re.exec(text)) !== null) out.push([m.index, m.index + m[0].length]);
  }
  const single = /(^|[^A-Za-z0-9])'([^'\n]{1,120}?)'(?![A-Za-z0-9])/g;
  let m;
  while ((m = single.exec(text)) !== null) {
    const start = m.index + m[1].length;
    out.push([start, start + m[2].length + 2]);
    single.lastIndex = start + m[2].length + 2;
  }
  return out;
}

// The endings a rule's last word may take when inflect is on. Short words (under
// four letters) match exactly, so "new" never catches "news". A word ending in a
// consonant and "e" drops the "e" before "-ing" ("leverage" -> "leveraging");
// "-es" follows only s, x, z, ch and sh; a consonant and "y" takes "-ies"/"-ied".
function inflectTail(term) {
  const w = (term.match(/[a-z0-9]+$/i) || [''])[0].toLowerCase();
  if (w.length < 4 || !/[a-z]$/.test(w)) return { cut: 0, tail: '' };
  if (/[^aeiou]e$/.test(w)) return { cut: 1, tail: '(?:e|es|ed|ing)' };
  if (/[^aeiou]y$/.test(w)) return { cut: 1, tail: '(?:y|ies|ied|ying)' };
  if (/(?:s|x|z|ch|sh)$/.test(w)) return { cut: 0, tail: '(?:es|ed|ing)?' };
  return { cut: 0, tail: '(?:s|ed|ing)?' };
}

// Match a term as a whole word/phrase, case-insensitive; hyphens and spaces inside
// it match either. With inflect, a rule about "leverage" also catches "leverages",
// "leveraged" and "leveraging" (see inflectTail); the word boundary still stops it
// running into an unrelated word. Returns the matched surface forms with their
// positions and whether each sits inside quotation marks, so the audit trail can
// quote them.
function findTerm(block, term, opts) {
  const inflect = !!(opts && opts.inflect);
  const wordEnd = /[a-z0-9]$/i.test(term);
  const inf = inflect && wordEnd ? inflectTail(term) : { cut: 0, tail: '' };
  const base = inf.cut ? term.slice(0, -inf.cut) : term;
  const t = base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[-\s]+/g, '[-\\s]+');
  // \b fails against a term ending in punctuation, so guard only word-character edges.
  const pre = /^[a-z0-9]/i.test(term) ? '\\b' : '';
  const post = wordEnd ? inf.tail + '\\b' : '';
  const re = new RegExp(pre + t + post, 'gi');
  const quoted = quotedRanges(block);
  const hits = [];
  let m;
  while ((m = re.exec(block)) !== null) {
    const at = m.index;
    hits.push({ surface: m[0], index: at, inQuote: quoted.some((r) => at >= r[0] && at < r[1]) });
    if (m.index === re.lastIndex) re.lastIndex++;
  }
  return hits;
}

// A small, defensible default set — only used if the profile names none and the
// brand hasn't opted out. These are the words the brand-context template itself
// lists as "words to avoid" in its example, i.e. AAJ's own house defaults.
const HOUSE_DEFAULT_AVOID = ['synergy', 'leverage', 'robust', 'seamless', 'cutting-edge', 'best-in-class', 'world-class', 'revolutionary', 'game-changing', 'unleash', 'supercharge'];

const HEDGES = ['very', 'really', 'quite', 'basically', 'actually', 'just', 'somewhat', 'fairly', 'rather', 'kind of', 'sort of', 'a bit', 'arguably', 'perhaps', 'maybe'];

/* ─────────────────────────────  profile mode  ───────────────────────────── */

// Extract a checkable voice profile from a brand-context brief's "Voice & tone"
// section. Deterministic parse — no inference, so the profile is auditable.
function profile(cfg) {
  const brief = cfg.brief || '';
  if (!brief.trim()) fail('profile mode needs a "brief" field containing the brand-context markdown');

  const out = {
    brand: cfg.brand || null,
    avoid: [],
    prefer: [],
    dos: [],
    donts: [],
    maxGrade: cfg.maxGrade ?? null,
    source: 'parsed from brief',
  };

  // Isolate the Voice & tone section
  const m = brief.match(/#+\s*Voice\s*&?\s*tone[^\n]*\n([\s\S]*?)(?=\n#+\s|\n*$)/i);
  const section = m ? m[1] : brief;

  const grab = (label) => {
    const re = new RegExp(`^[-*]?\\s*${label}\\s*:?\\s*(.+)$`, 'im');
    const mm = section.match(re);
    return mm ? mm[1].trim() : '';
  };
  const listify = (s) => s
    .split(/[,;·]|\band\b/i)
    .map((x) => x.trim()
      .replace(/^[-*\s]+/, '')          // leading bullet/dash
      .replace(/^["'“”‘’]+|["'“”‘’]+$/g, '')  // wrapping quotes
      .replace(/[.。]+$/, '')           // trailing period
      .trim())
    .filter((x) => x && x.length > 1);

  const avoidLine = grab('words to avoid') || grab('avoid') || grab("don't");
  const preferLine = grab('words to use') || grab('prefer') || grab('do');

  out.avoid = listify(avoidLine);
  out.prefer = listify(preferLine);

  // Do / Don't can also appear as their own labelled lines
  const doLine = grab('do');
  const dontLine = grab("don't") || grab('dont') || grab('do not');
  if (doLine && doLine !== preferLine) out.dos = listify(doLine);
  if (dontLine && dontLine !== avoidLine) out.donts = listify(dontLine);

  // Reading-level ceiling, if stated
  const gm = section.match(/grade\s*(?:level|ceiling|max(?:imum)?)?\s*[:=<]?\s*(\d{1,2})/i);
  if (gm && out.maxGrade == null) out.maxGrade = parseInt(gm[1], 10);

  out.avoidEmpty = out.avoid.length === 0;
  return { __profile: out };
}

/* ─────────────────────────────  check mode  ───────────────────────────── */

function resolveProfile(cfg) {
  // Accept an inline profile, a profile parsed from a brief, or fall back to house defaults.
  let p = cfg.profile;
  if (!p && cfg.brief) p = profile({ brief: cfg.brief, brand: cfg.brand, maxGrade: cfg.maxGrade }).__profile;
  if (!p) p = {};
  // Word lists are lists of words; a number or a blank in one is a mistake to name, not to crash on.
  ['avoid', 'prefer'].forEach((k) => {
    if (p[k] == null) return;
    if (!Array.isArray(p[k])) fail(`profile "${k}" must be a list of words or phrases`);
    p[k].forEach((w, i) => { if (typeof w !== 'string' || !w.trim()) fail(`profile "${k}" item ${i + 1} must be a word or phrase (got ${JSON.stringify(w)})`); });
  });
  const grade = p.maxGrade ?? cfg.maxGrade;
  if (grade != null && (typeof grade !== 'number' || !Number.isFinite(grade) || grade < 1 || grade > 20)) {
    fail(`"maxGrade" must be a reading grade from 1 to 20 (got ${JSON.stringify(grade)})`);
  }
  const avoid = (p.avoid && p.avoid.length) ? p.avoid : (cfg.useHouseDefaults !== false ? HOUSE_DEFAULT_AVOID : []);
  return {
    brand: p.brand || cfg.brand || 'Brand',
    avoid: avoid.map((w) => w.toLowerCase()),
    prefer: (p.prefer || []).map((w) => w.toLowerCase()),
    maxGrade: p.maxGrade ?? cfg.maxGrade ?? 10,
    checkHedges: cfg.checkHedges !== false,
    usedHouseDefaults: !(p.avoid && p.avoid.length),
  };
}

function checkBlock(block, prof, idx) {
  const findings = [];

  for (const term of prof.avoid) {
    for (const hit of findTerm(block, term, { inflect: true })) {
      if (hit.inQuote) {
        findings.push({ type: 'banned-quoted', severity: 'info', term: hit.surface, rule: term, index: hit.index,
          note: `"${hit.surface}" is inside quotation marks, so possibly discussed rather than used; not counted` });
      } else {
        findings.push({ type: 'banned', severity: 'block', term: hit.surface, rule: term, index: hit.index,
          note: hit.surface.toLowerCase() === term ? `"${hit.surface}" is on this brand's avoid list` : `"${hit.surface}" matches "${term}" on this brand's avoid list` });
      }
    }
  }

  if (prof.checkHedges) {
    for (const h of HEDGES) {
      for (const hit of findTerm(block, h)) {
        findings.push({ type: 'hedge', severity: 'warn', term: hit.surface,
          note: `hedge "${hit.surface}" weakens the claim` });
      }
    }
  }

  const grade = gradeLevel(block);
  if (grade > prof.maxGrade + 0.5) {
    findings.push({ type: 'reading-level', severity: 'warn', term: null,
      note: `reads at grade ${grade.toFixed(1)}, ceiling is ${prof.maxGrade}` });
  }

  // longest sentence — a proxy the reading grade can miss on short blocks
  const longest = sentences(block).reduce((a, s) => Math.max(a, words(s).length), 0);
  if (longest > 30) {
    findings.push({ type: 'long-sentence', severity: 'warn', term: null,
      note: `${longest}-word sentence; consider splitting` });
  }

  const blockingCount = findings.filter((f) => f.severity === 'block').length;
  const warnCount = findings.filter((f) => f.severity === 'warn').length;
  return {
    idx,
    text: block,
    excerpt: block.length > 90 ? block.slice(0, 87) + '...' : block,
    grade: Number(grade.toFixed(1)),
    findings,
    verdict: blockingCount > 0 ? 'REVISE' : (warnCount ? 'WARN' : 'PASS'),
  };
}

function check(cfg) {
  const text = cfg.file != null ? cfg.file : cfg.content;
  if (typeof text !== 'string' || !text.trim()) {
    fail('check mode needs "content" (the text to check) or "file" (its contents)');
  }
  const prof = resolveProfile(cfg);
  const blocks = splitBlocks(text).map((b, i) => checkBlock(b, prof, i + 1));

  const totalBlocks = blocks.length;
  const revise = blocks.filter((b) => b.verdict === 'REVISE').length;
  const warn = blocks.filter((b) => b.verdict === 'WARN').length;
  const pass = totalBlocks - revise - warn;
  const conformance = totalBlocks ? pass / totalBlocks : 1;

  const allFindings = blocks.flatMap((b) => b.findings.map((f) => ({ ...f, block: b.idx })));
  const bannedHits = allFindings.filter((f) => f.type === 'banned');
  const bannedByTerm = {};
  for (const f of bannedHits) bannedByTerm[f.rule] = (bannedByTerm[f.rule] || 0) + 1;
  // Words the brand wants to see: which of them the content uses, quoted or not.
  const preferUsed = prof.prefer.filter((w) => findTerm(text, w, { inflect: true }).length > 0);

  return {
    __check: {
      brand: prof.brand,
      profileUsed: prof.usedHouseDefaults ? 'House defaults (no brand avoid-list found)' : 'brand profile',
      maxGrade: prof.maxGrade,
      totalBlocks, pass, warn, revise,
      conformance,
      verdict: revise > 0 ? 'REVISE' : (warn > 0 ? 'PASS WITH NOTES' : 'PASS'),
      blocks,
      bannedByTerm,
      prefer: prof.prefer,
      preferUsed,
      allFindings,
    },
  };
}
/* aaj:core:end */

/* ─────────────────────────────  rendering  ───────────────────────────── */

const pad = (s, n) => { s = String(s); return s + ' '.repeat(Math.max(0, n - s.length)); };
const padL = (s, n) => { s = String(s); return ' '.repeat(Math.max(0, n - s.length)) + s; };
function bar(v, w = 22) { const f = Math.round(Math.max(0, Math.min(1, v)) * w); return '█'.repeat(f) + '░'.repeat(w - f); }

function die(msg) {
  console.error(`error: ${msg}\n\nRun --help for usage, or --demo for a worked example.`);
  process.exit(1);
}

function renderProfile(p) {
  const out = [];
  out.push('Voice profile' + (p.brand ? `: ${p.brand}` : ''));
  out.push('═'.repeat(56));
  out.push('');
  out.push(`Words to avoid   ${p.avoid.length ? p.avoid.join(', ') : '(none found: check will use house defaults)'}`);
  if (p.prefer.length) out.push(`Words to prefer  ${p.prefer.join(', ')}`);
  if (p.dos.length) out.push(`Do               ${p.dos.join('; ')}`);
  if (p.donts.length) out.push(`Don't            ${p.donts.join('; ')}`);
  out.push(`Grade ceiling    ${p.maxGrade != null ? p.maxGrade : '(not stated: check defaults to 10)'}`);
  out.push('');
  if (p.avoidEmpty) {
    out.push('⚠  No avoid-list parsed from the brief. Either the Voice & tone section');
    out.push('   has no "words to avoid" line, or it is phrased differently. Add one, or');
    out.push('   the check will fall back to AAJ house defaults.');
  } else {
    out.push('Ready to check against. Pass this object as "profile" to check mode,');
    out.push('or pass the same brief and it will be re-parsed.');
  }
  return out.join('\n');
}

function renderCheck(r) {
  const out = [];
  out.push(`Brand voice governance: ${r.brand}`);
  out.push('═'.repeat(56));
  out.push('');
  out.push(`Verdict   ${sentenceCase(r.verdict)}`);
  out.push('');
  out.push(`  Conformance   ${padL((r.conformance * 100).toFixed(0) + '%', 5)}  ${bar(r.conformance)}   ${r.pass}/${r.totalBlocks} blocks clean`);
  out.push(`  Profile       ${r.profileUsed}`);
  out.push(`  Grade ceiling ${r.maxGrade}`);
  out.push('');
  out.push(`  ${r.revise} to revise, ${r.warn} with notes, ${r.pass} pass`);
  out.push('');

  if (r.prefer.length) {
    out.push(`  Words to prefer used: ${r.preferUsed.length} of ${r.prefer.length}${r.preferUsed.length ? ' (' + r.preferUsed.join(', ') + ')' : ''}`);
    out.push('');
  }

  if (Object.keys(r.bannedByTerm).length) {
    out.push('Banned terms found');
    for (const [term, n] of Object.entries(r.bannedByTerm).sort((a, b) => b[1] - a[1])) {
      out.push(`  ${pad('"' + term + '"', 22)}${n}×`);
    }
    out.push('');
  }

  out.push('By block');
  for (const b of r.blocks) {
    const tag = b.verdict === 'REVISE' ? '✗ Revise' : b.verdict === 'WARN' ? '! Notes ' : '✓ Pass  ';
    out.push(`  ${tag}  #${pad(b.idx, 3)} ${b.excerpt}`);
    for (const f of b.findings) {
      const mark = f.severity === 'block' ? '        ✗' : f.severity === 'info' ? '        ~' : '        -';
      out.push(`${mark} ${f.note}`);
    }
  }
  out.push('');

  out.push('Audit trail');
  out.push(`  ${r.allFindings.length} finding(s) across ${r.totalBlocks} block(s). Each is quoted above with its`);
  out.push('  block number, so an editor or a compliance log can trace every flag to its');
  out.push('  source. Blocking findings (✗) violate a stated brand rule; notes (-) are');
  out.push('  advisory and do not fail the check; quoted mentions (~) are not counted.');
  out.push('');

  out.push('What this means');
  if (r.revise > 0) {
    out.push('  Content violates the brand\'s own stated voice rules. These are not style');
    out.push('  opinions: they are the do/don\'t list the brand wrote for itself. Fix the');
    out.push('  ✗ blocks before publishing; the notes can wait.');
  } else if (r.warn > 0) {
    out.push('  No hard violations. The notes are advisory: hedges, long sentences, or');
    out.push('  a block reading above the grade ceiling. Clear them if it\'s a flagship');
    out.push('  page; leave them if the schedule is tight.');
  } else {
    out.push('  Conforms to the brand\'s stated voice. This checks conformance, not quality:');
    out.push('  run aaj-copywriting/copy-scorer for clarity and claim-defensibility.');
  }
  if (r.profileUsed.startsWith('HOUSE')) {
    out.push('');
    out.push('  Note: no brand avoid-list was supplied, so this ran against AAJ house');
    out.push('  defaults. Capture the brand\'s real words-to-avoid in brand-product-context');
    out.push('  for a check that reflects THIS brand rather than a generic one.');
  }
  return out.join('\n');
}

/* ─────────────────────────────  CLI  ───────────────────────────── */

const HELP = `
AAJ brand-voice-governance engine

  node voice-check.js check   '<json>'
  node voice-check.js profile '<json>'
  node voice-check.js '<json>'         # mode from the shape: "content" = check, "brief" = profile
  node voice-check.js --demo
  node voice-check.js --help

This checks whether content conforms to a brand's OWN stated voice rules. It is
not a general copy-quality scorer: for clarity and claim-defensibility use
aaj-copywriting/copy-scorer.js. The two are complementary: one asks "is this good
copy", this one asks "does this sound like THIS brand".

Check: score content against a voice profile
  {
    "brand": "Example Co.",
    "content": "the text to check, in markdown or plain paragraphs",
    "profile": {                     // optional: omit to parse from "brief"
      "avoid": ["synergy","leverage","robust"],
      "prefer": ["plain","concrete"],
      "maxGrade": 9
    },
    "brief": "...full brand-context markdown...",   // alt. to profile
    "maxGrade": 9,                   // reading-grade ceiling (default 10)
    "checkHedges": true,             // flag very/really/just/etc (default true)
    "useHouseDefaults": true         // if no avoid-list, use AAJ defaults (default true)
  }

Profile: extract a checkable profile from a brand-context brief
  {
    "brand": "Example Co.",
    "brief": "...markdown containing a 'Voice & tone' section...",
    "maxGrade": 9                    // optional override
  }

  Feed profile output back into check as "profile", or just set "brief" to
  check directly and it re-parses.

Severities:  ✗ block  = violates a stated brand rule (fails the check)
             -  note   = advisory (hedge, long sentence, over grade ceiling)
`;

const DEMO_BRIEF = `# Brand & Product Context — Example Co.

## Voice & tone
- Defining adjectives: plain-spoken, practical, a little irreverent.
- Do: short sentences, concrete examples.
- Don't: enterprise jargon, "synergy," "leverage."
- Words to avoid: synergy, leverage, robust, seamless, best-in-class.
- Grade ceiling: 9
`;

const DEMO_CONTENT = `Example Co. is a robust, best-in-class analytics platform.

We help you leverage seamless data synergy across your entire organization, unlocking actionable insights that drive real, measurable outcomes for teams who are serious about growth and want to move fast without the overhead.

Set up in an afternoon. No SQL, no data hire.

Our platform is basically just the easiest way to actually see what your users really do.`;

function main() {
  const argv = process.argv.slice(2);

  if (argv.length === 0 || argv.includes('--help') || argv.includes('-h')) {
    console.log(HELP.trim());
    return;
  }

  if (argv.includes('--demo')) {
    console.log('▸ Demo 1: profile mode (extract rules from a brief)\n');
    const p = profile({ brief: DEMO_BRIEF, brand: 'Example Co.' }).__profile;
    console.log(renderProfile(p));
    console.log('\n\n▸ Demo 2: check mode (content against those rules)\n');
    const r = check({ brand: 'Example Co.', content: DEMO_CONTENT, profile: p }).__check;
    console.log(renderCheck(r));
    console.log('\n(Demo data. Replace with a real brief and real content.)');
    return;
  }

  let mode = argv[0];
  let raw = argv[1];
  let cfg;

  // One JSON argument with no mode word: route by its shape. This is how the
  // hosted MCP server calls every engine. "content" means check, "brief"
  // alone means profile; an explicit "mode" field wins.
  if (raw === undefined && /^\s*\{/.test(mode)) {
    raw = mode;
    try { cfg = JSON.parse(raw); }
    catch (e) { die(`could not parse JSON: ${e.message}`); }
    strictShapes(cfg, shapeRules());
    mode = typeof cfg.mode === 'string' ? cfg.mode
      : cfg.content !== undefined ? 'check'
      : cfg.brief !== undefined ? 'profile'
      : null;
    if (!mode) die('a JSON config needs "content" (to check it against the voice) or "brief" (to build a profile from it), or a "mode" field of "check" or "profile".');
  }

  if (!raw) die(`mode "${mode}" needs a JSON argument. Try --demo to see the shape.`);

  if (cfg === undefined) {
    try { cfg = JSON.parse(raw); }
    catch (e) { die(`could not parse JSON: ${e.message}`); }
    strictShapes(cfg, shapeRules());
  }

  try {
    if (mode === 'check') console.log(renderCheck(check(cfg).__check));
    else if (mode === 'profile') console.log(renderProfile(profile(cfg).__profile));
    else die(`unknown mode "${mode}". Use check, profile, --demo, or --help.`);
  } catch (e) {
    if (e && e.isInputError) die(e.message);
    throw e;
  }
}

// Strict shapes (AAJ engine audit, Dec 11, 2026). Before the engine reads its input, the input must be
// an object, and every list, object, number and piece of text named in shapeRules() is checked: a list
// is a list, an item in a list is never null, an object is never a list, and text is text. Anything else
// is refused by name, never crashed on or printed as [object Object]. A field left out, null or ""
// keeps its documented meaning: it is read as left out. "list[]" is each item of a list, counted
// from 1 in a refusal; "*" is each key of an object. An engine that reports its own errors passes fail.
function shapeRules() {
  return [
    ['brand', 'text'],
    ['brief', 'text']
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
if (require.main === module) main();

module.exports = {
  check, profile, checkBlock, resolveProfile,
  splitBlocks, gradeLevel, findTerm, quotedRanges, syllables,
  HOUSE_DEFAULT_AVOID, HEDGES,
};
