/**
 * founder-channel.js: AAJ founder-led content engine
 *
 * Two checks, both from the AAJ Founder-Led LinkedIn Playbook:
 *   scoreSetup(setup): is this account ready to start posting at all?
 *   checkPost(post):   does this draft follow the drafting rules?
 *
 * Scope note: this is a RUBRIC, not a prediction. It cannot know whether a post
 * will travel, and nothing here makes an account work. What it does is refuse to
 * let a founder start on a purpose they have not written, themes a competitor
 * could own, an empty bank, or a cadence built for their best week.
 *
 * Setup shape:
 *   {
 *     purpose:   String,   // "I help [who] with [what problem]"
 *     themes: [ { name, source: "seen"|"believe"|"done", competitorCouldPost: Boolean } ],
 *     profile:   { headlineSaysWhoYouHelp: Boolean, featuredIsUseful: Boolean,
 *                  featuredIsSalesPage: Boolean },
 *     bank:      [ { title, theme } ],   // drafted posts ready before launch
 *     cadence:   { postsPerWeek: Number, isWorstWeekNumber: Boolean },
 *     attribution: { askedOnIntakeForm: Boolean, askedOnFirstCall: Boolean }
 *   }
 *
 * Command line:
 *   node founder-channel.js                 # demo, labelled as a demo
 *   node founder-channel.js --help
 *   node founder-channel.js '{"check":"scoreSetup","input":{ ... }}'
 *     check is one of: scoreSetup, checkPost.
 *     input is the object that function takes, as described above.
 *     Prints the result as JSON. An unknown check, an unknown top-level
 *     field or a missing input stops the run with an error that says why.
 */

// --- AAJ arg normalisation ---------------------------------------------------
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

const SOURCE_LABEL = {
  seen: "What you have seen repeatedly",
  believe: "What you believe that your category does not",
  done: "What you have done first-hand",
};

// A bank of eight is four weeks at the usual floor of two a week — enough to
// survive the first busy month without writing.
const BANK_FLOOR = 8;

function scoreSetup(setup) {
  const s = setup || {};
  const themes = Array.isArray(s.themes) ? s.themes.filter(Boolean) : [];
  const bank = Array.isArray(s.bank) ? s.bank.filter(Boolean) : [];
  const profile = s.profile || {};
  const cadence = s.cadence || {};
  const attr = s.attribution || {};

  const checks = [];
  const add = (label, pass, points, note) =>
    checks.push({ label, pass: !!pass, points: pass ? points : 0, max: points, note });

  // 1. What is the account for? (Step 1)
  const purpose = String(s.purpose || "").trim();
  add("One-line purpose written", purpose.length > 0, 15,
    purpose || "\"I help [who] with [what problem]\". Without it there is no way to tell a good post from a popular one");

  // 2. Three things only this founder can say (Step 2)
  add("Exactly three themes", themes.length === 3, 15,
    `${themes.length} named. Three makes you known for something, ten makes you known for nothing`);

  const badSource = themes.filter(t => !SOURCE_LABEL[t.source]);
  add("Every theme traced to seen / believe / done", themes.length > 0 && badSource.length === 0, 15,
    badSource.length
      ? `${badSource.length} untraced (${badSource.map(t => t.name || "unnamed").join(", ")})`
      : "Ownable material comes from those three places and nowhere else");

  const copyable = themes.filter(t => t.competitorCouldPost);
  add("Every theme survives the competitor test", themes.length > 0 && copyable.length === 0, 20,
    copyable.length
      ? `A competitor's founder could post ${copyable.length} unchanged (${copyable.map(t => t.name || "unnamed").join(", ")})`
      : "Nothing here could run unchanged on a competitor's account");

  // 3. The profile every good post sends people to (Step 4)
  add("Headline says who you help", profile.headlineSaysWhoYouHelp, 5,
    "Not a job title. The headline is read by people arriving from a post");
  add("Featured section holds something usable", profile.featuredIsUseful && !profile.featuredIsSalesPage, 5,
    profile.featuredIsSalesPage ? "A sales page is featured. Feature a guide, a tool or a template instead"
                                : "One thing a buyer can use today");

  // 4. The bank, before the first post (Step 5)
  add(`Bank of at least ${BANK_FLOOR} drafts before launch`, bank.length >= BANK_FLOOR, 10,
    `${bank.length} drafted. ${BANK_FLOOR} is about four weeks at the usual floor, which is what carries you through a busy month`);

  // 5. A floor, not a target (Step 7)
  const ppw = Number(cadence.postsPerWeek) || 0;
  add("Cadence is a worst-week floor", ppw > 0 && cadence.isWorstWeekNumber === true, 10,
    ppw ? `${ppw}/week. Set the lowest number you can keep in your worst week, then protect it`
        : "No cadence set");

  // 6. The half of the channel analytics cannot see (Step 8)
  add("\"How did you hear about us?\" is being asked", attr.askedOnIntakeForm || attr.askedOnFirstCall, 5,
    "Most of this channel's results arrive privately. If you do not ask, you cannot see them");

  const score = checks.reduce((t, c) => t + c.points, 0);
  const max = checks.reduce((t, c) => t + c.max, 0);
  const pct = Math.round((score / max) * 100);
  const blockers = checks.filter(c => !c.pass && c.max >= 15).map(c => c.label);

  // Repeats in the bank — two drafts on the same theme making the same point is
  // the common first-batch failure.
  const seenTitles = new Map();
  const repeats = [];
  bank.forEach(p => {
    const key = String(p.title || "").toLowerCase().replace(/[^a-z0-9 ]/g, "").trim();
    if (!key) return;
    if (seenTitles.has(key)) repeats.push(p.title);
    else seenTitles.set(key, true);
  });

  const themeNames = new Set(themes.map(t => t.name));
  const offTheme = bank.filter(p => p.theme && themeNames.size && !themeNames.has(p.theme))
                       .map(p => p.title);

  let verdict, reason;
  if (blockers.length) {
    verdict = "Not ready to post";
    reason = `Blocked on: ${blockers.join("; ")}. Starting without these produces an account nobody can describe.`;
  } else if (pct >= 80) {
    verdict = "Start posting";
    reason = "The purpose is written, the themes are yours, and there is enough in the bank to survive a busy month.";
  } else if (pct >= 60) {
    verdict = "Close the gaps first";
    reason = "The core is there. Fix what is listed below before the first post rather than after.";
  } else {
    verdict = "Keep setting up";
    reason = "Too much of this rests on posting regularly rather than on having something only you can say.";
  }

  return {
    purpose: purpose || "(not written)",
    score, max, pct, verdict, reason,
    checks,
    themes: themes.map(t => ({
      name: t.name,
      source: SOURCE_LABEL[t.source] || "Untraced",
      ownable: !t.competitorCouldPost,
    })),
    bankSize: bank.length,
    bankRepeats: repeats,
    bankOffTheme: offTheme,
    judgeOn: [
      "Conversations started: DMs, comment threads and calls that began with a post",
      "Self-reported source: how often LinkedIn or your name appears in \"How did you hear about us?\"",
      "Whether new followers match the buyer in the Step 1 sentence",
    ],
    notes: [
      "This is a rubric, not a prediction. No score here makes the channel work.",
      "Judge the channel at ninety days, on conversations rather than impressions.",
    ],
  };
}

const BAIT = [
  [/\bagree\?/i, "\"Agree?\""],
  [/\bthoughts\?\s*$/i, "\"Thoughts?\" as the close"],
  [/comment\s+(yes|below|"?\w+"?\s+and)/i, "Comment-to-receive bait"],
  [/\bwho else\b/i, "\"Who else…\""],
  [/\bdrop a\b/i, "\"Drop a…\""],
  [/\brepost (this|if)\b/i, "Repost bait"],
  [/👇/, "Pointing-down emoji bait"],
];

/** Draft check — the Step 6 rules, applied to one post. */
function checkPost(post) {
  const p = post || {};
  const text = String(p.text || "");
  const lines = text.split(/\n+/).map(l => l.trim()).filter(Boolean);
  const firstLine = lines[0] || "";
  const words = text.split(/\s+/).filter(Boolean).length;
  const figures = Array.isArray(p.figures) ? p.figures : [];
  const themes = Array.isArray(p.themes) ? p.themes : [];

  const issues = [];

  if (!firstLine) issues.push("Empty draft.");
  else if (p.firstLineCarriesThePoint === false)
    issues.push("First line is a warm-up. Most people read it and nothing else: put the point there.");

  if (p.ideaCount && p.ideaCount > 1)
    issues.push(`${p.ideaCount} ideas in one post. A second idea is a second post.`);

  const unsourced = figures.filter(f => !f || !f.source).map(f => (f && f.value) || "(figure)");
  if (unsourced.length)
    issues.push(`Figure with no source in the post: ${unsourced.join(", ")}. A borrowed number is how you end up correcting yourself in public.`);

  BAIT.forEach(([re, label]) => {
    if (re.test(text)) issues.push(`Engagement bait: ${label}. It gets reactions from the wrong people.`);
  });

  if (p.customerResult && !p.writtenPermission)
    issues.push("Customer result with no written permission. No logos, no numbers, no name.");

  if (p.inventedProof)
    issues.push("Composite or illustrative customer detail. Never invent the proof you do not have yet.");

  if (p.theme && themes.length && !themes.includes(p.theme))
    issues.push(`"${p.theme}" is outside the three themes. Post it elsewhere or change the themes deliberately.`);

  if (p.isPromotional && !p.saysSoPlainly)
    issues.push("Promotional without saying so. Buyers forgive an honest pitch far more readily than a disguised one.");

  return {
    words,
    firstLine,
    ready: issues.length === 0,
    issues,
    cadenceRule: "Protect the floor, not the peak. In a heavy quarter, post from the bank and write nothing new.",
  };
}

module.exports = { scoreSetup, checkPost };

// --- demo --------------------------------------------------------------------
if (require.main === module && (process.argv.includes("--demo") || process.argv.length <= 2)) {
  if (!process.argv.includes("--demo")) console.log("(no input, so this is the built-in demo. Run --help to see how to pass your own.)");
  const P = (...a) => console.log(...a);
  const show = (r) => {
    P(`\n"${r.purpose}"`);
    P(`${r.score}/${r.max} (${r.pct}%) · ${r.verdict}`);
    P(r.reason);
    const failed = r.checks.filter(c => !c.pass);
    if (failed.length) {
      P("failed checks:");
      failed.forEach(c => P(`  - ${c.label}: ${c.note}`));
    }
    P(`bank: ${r.bankSize} drafts${r.bankRepeats.length ? `, repeats: ${r.bankRepeats.join("; ")}` : ""}${r.bankOffTheme.length ? `, off-theme: ${r.bankOffTheme.join("; ")}` : ""}`);
  };

  P("=== A. THE USUAL START (post first, work it out later) ===");
  show(scoreSetup({
    purpose: "",
    themes: [
      { name: "Startup lessons", source: "believe", competitorCouldPost: true },
      { name: "Hiring tips", source: null, competitorCouldPost: true },
    ],
    profile: { headlineSaysWhoYouHelp: false, featuredIsUseful: false, featuredIsSalesPage: true },
    bank: [{ title: "Why culture matters", theme: "Startup lessons" }],
    cadence: { postsPerWeek: 5, isWorstWeekNumber: false },
    attribution: {},
  }));

  P("\n=== B. THE SAME FOUNDER, SET UP PROPERLY ===");
  show(scoreSetup({
    purpose: "I help mid-market HR leaders fix onboarding that stalls in the first 30 days",
    themes: [
      { name: "What forty onboarding rebuilds have in common", source: "seen", competitorCouldPost: false },
      { name: "Ninety-day onboarding is a scheduling artefact, not a design", source: "believe", competitorCouldPost: false },
      { name: "What we measured when we cut our own to thirty", source: "done", competitorCouldPost: false },
    ],
    profile: { headlineSaysWhoYouHelp: true, featuredIsUseful: true, featuredIsSalesPage: false },
    bank: [
      { title: "The handoff nobody owns", theme: "What forty onboarding rebuilds have in common" },
      { title: "Why day 31 is arbitrary", theme: "Ninety-day onboarding is a scheduling artefact, not a design" },
      { title: "What we cut first", theme: "What we measured when we cut our own to thirty" },
      { title: "The manager is the bottleneck", theme: "What forty onboarding rebuilds have in common" },
      { title: "A checklist is not a programme", theme: "Ninety-day onboarding is a scheduling artefact, not a design" },
      { title: "The number we got wrong", theme: "What we measured when we cut our own to thirty" },
      { title: "One question that predicts week four", theme: "What forty onboarding rebuilds have in common" },
      { title: "What we cut first", theme: "What we measured when we cut our own to thirty" },
    ],
    cadence: { postsPerWeek: 2, isWorstWeekNumber: true },
    attribution: { askedOnIntakeForm: true, askedOnFirstCall: true },
  }));

  P("\n=== DRAFT CHECK (Step 6) ===");
  const bad = checkPost({
    text: "I've been thinking a lot about onboarding lately.\n\nMost companies get it wrong. 70% of new hires decide in the first month.\n\nAgree? 👇",
    firstLineCarriesThePoint: false,
    ideaCount: 2,
    figures: [{ value: "70%", source: null }],
    theme: "Hiring tips",
    themes: ["What forty onboarding rebuilds have in common"],
  });
  P(`draft A, ${bad.words} words: ${bad.ready ? "ready" : "not ready"}`);
  bad.issues.forEach(i => P("  - " + i));

  const good = checkPost({
    text: "Day 31 is the most arbitrary date in onboarding.\n\nWe picked ninety days because the quarter is ninety days, not because anyone learns on that schedule. When we rebuilt ours around the first thirty, the only thing we lost was the part nobody was doing anyway.",
    firstLineCarriesThePoint: true,
    ideaCount: 1,
    figures: [],
    theme: "Ninety-day onboarding is a scheduling artefact, not a design",
    themes: ["Ninety-day onboarding is a scheduling artefact, not a design"],
  });
  P(`\ndraft B, ${good.words} words: ${good.ready ? "ready" : "not ready"}`);
  good.issues.forEach(i => P("  - " + i));
  P(good.cadenceRule);

  P("\nThis is a rubric, not a prediction. Judge the channel at ninety days, on conversations.");
}

// --- command line ------------------------------------------------------------
// Anything other than the demo: --help prints the header, a JSON argument runs
// one check. Nothing is silently ignored.
if (require.main === module && process.argv.length > 2 && !process.argv.includes("--demo")) {
  const arg = process.argv[2];
  if (arg === "--help" || arg === "-h") {
    console.log(require("fs").readFileSync(__filename, "utf8").split("*/")[0].replace(/^[\s\S]*?\/\*+/, ""));
    process.exit(0);
  }
  const CHECKS = { scoreSetup, checkPost };
  const fail = (m) => { console.error(m + "\nRun --help for the input shape."); process.exit(1); };
  let req;
  try { req = JSON.parse(arg); } catch (e) { fail("Invalid JSON: " + e.message); }
  if (!req || typeof req !== "object" || Array.isArray(req)) fail('The input must be a JSON object: {"check": "...", "input": {...}}.');
  strictShapes(req, shapeRules());
  const extra = Object.keys(req).filter((k) => k !== "check" && k !== "input");
  if (extra.length) fail("Unrecognised field" + (extra.length > 1 ? "s" : "") + ": " + extra.map((k) => '"' + k + '"').join(", ") + '. Expected: "check" and "input".');
  if (!Object.prototype.hasOwnProperty.call(CHECKS, req.check)) fail('"check" must be one of: ' + Object.keys(CHECKS).join(", ") + ".");
  if (!req.input || typeof req.input !== "object" || Array.isArray(req.input)) fail('"input" is required: the object that ' + req.check + " takes.");
  const FIELDS = {
    scoreSetup: ["themes", "bank", "profile", "cadence", "attribution", "purpose"],
    checkPost: ["text", "figures", "themes", "firstLineCarriesThePoint", "ideaCount", "customerResult", "writtenPermission", "inventedProof", "theme", "isPromotional", "saysSoPlainly"],
  };
  const badIn = Object.keys(req.input).filter((k) => !FIELDS[req.check].includes(k));
  // Strict numbers (AAJ engine audit, Nov 22, 2026): a count given as a word or below 1 is refused.
  if (req.input.ideaCount != null && !(Number.isInteger(req.input.ideaCount) && req.input.ideaCount >= 1)) fail('"ideaCount" must be a whole number, 1 or more (got ' + JSON.stringify(req.input.ideaCount) + ").");
  if (badIn.length) fail("Unrecognised field" + (badIn.length > 1 ? "s" : "") + " in input: " + badIn.map((k) => '"' + k + '"').join(", ") + ". Expected: " + FIELDS[req.check].join(", ") + ".");
  let result;
  try { result = CHECKS[req.check](req.input); } catch (e) { fail(req.check + " could not run on that input: " + e.message); }
  console.log(JSON.stringify(result, null, 2));
}

// Strict shapes (AAJ engine audit, Dec 11, 2026). Before the engine reads its input, the input must be
// an object, and every list, object, number and piece of text named in shapeRules() is checked: a list
// is a list, an item in a list is never null, an object is never a list, and text is text. Anything else
// is refused by name, never crashed on or printed as [object Object]. A field left out, null or ""
// keeps its documented meaning: it is read as left out. "list[]" is each item of a list, counted
// from 1 in a refusal; "*" is each key of an object. An engine that reports its own errors passes fail.
function shapeRules() {
  return [
    ['input.text', 'text']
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
