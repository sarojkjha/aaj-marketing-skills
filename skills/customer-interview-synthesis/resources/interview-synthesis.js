#!/usr/bin/env node
/*
 * AAJ Customer Interview Synthesis: engine
 * Part of the "customer-interview-synthesis" Agent Skill.
 *
 * AAJ's position: an interview programme produces a persona or a
 * positioning decision only when the same problems come up, unprompted,
 * across enough people, and when new interviews stop adding new themes.
 * So the engine counts themes across interviews (not quotes, which
 * over-weight the talkative), weights them by how much the problem costs
 * the person, separates patterns from anecdotes, checks whether the
 * programme has saturated, and says whether to keep interviewing. The
 * thresholds are AAJ's rules and are labelled as such.
 *
 * Usage
 *   node interview-synthesis.js                    # demo
 *   node interview-synthesis.js '<json-config>'    # your own
 *   node interview-synthesis.js --help
 *
 * Config (JSON)
 *
 *   {
 *     "interviews": [                       // in the order they were done
 *       { "id": "I-01", "segment": "owner-operator",
 *         "notes": [
 *           { "theme": "double booking", "severity": 3,   // 1 annoying, 2 costs time, 3 costs money or customers
 *             "quote": "Lost a job last month because two crews showed up.",
 *             "workaround": "whiteboard photo on WhatsApp", "wouldPay": true }
 *         ] }
 *     ],
 *     "question": "Why do small contractors lose jobs?"   // optional, printed back
 *   }
 *
 * Theme names are matched case-insensitively after trimming; code them
 * consistently before running.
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

'use strict';

/* aaj:core:begin: copied verbatim into any AAJ tool that runs this engine */
var MIN_INTERVIEWS = 5;        // below this many interviews nothing is a pattern and saturation is not judged (engine rule)
var PATTERN_SHARE = 0.4;       // a theme raised in at least this share of interviews ... (engine rule)
var PATTERN_MIN = 3;           // ... and by at least this many people is a pattern (engine rule)
var SATURATION_WINDOW = 3;     // no new theme in the last this-many interviews means the programme has saturated (engine rule)
var SEGMENT_CONCENTRATION = 0.75; // a theme with this share of its mentions from one segment is segment-specific (engine rule)

function inputError(msg) { var e = new Error(msg); e.isInputError = true; return e; }
function isNum(v) { return typeof v === 'number' && isFinite(v); }
function norm(s) { return String(s || '').toLowerCase().replace(/\s+/g, ' ').trim(); }

// Strict numbers (AAJ engine audit, Nov 22, 2026). A number that is given must be a finite number in
// its range. A field left out, or blank, keeps its documented meaning; a word or a negative is refused
// by name, never read as 0 or as "not given". rules: [path, min, max, words]; "list[]" walks a list.
function strictNumbers(cfg, rules, fail) {
  rules.forEach(function (r) {
    var parts = r[0].split('.');
    (function walk(o, i, where) {
      if (o == null || typeof o !== 'object') return;
      var p = parts[i], list = p.slice(-2) === '[]', key = list ? p.slice(0, -2) : p;
      if (list) {
        if (Array.isArray(o[key])) o[key].forEach(function (x, j) { walk(x, i + 1, where + key + '[' + (j + 1) + '].'); });
        return;
      }
      if (i < parts.length - 1) { walk(o[key], i + 1, where + key + '.'); return; }
      var v = o[key];
      if (v == null || v === '') return;
      if (typeof v !== 'number' || !isFinite(v) || v < r[1] || v > r[2]) fail('"' + where + key + '" must be ' + r[3] + ' (got ' + JSON.stringify(v) + ').');
    })(cfg, 0, '');
  });
}

function synthesise(cfg) {
  cfg = cfg || {};
  strictNumbers(cfg, [
    ['interviews[].notes[].severity', 1, 3, 'a severity from 1 to 3 (1 annoying, 2 costs time, 3 costs money or customers)']
  ], function (m) { throw inputError(m); });
  var interviews = Array.isArray(cfg.interviews) ? cfg.interviews : [];
  if (!interviews.length) throw inputError('"interviews" needs at least one interview with notes.');
  var N = interviews.length;
  var themes = {};
  var segmentsSeen = {};
  var newPerInterview = [];
  var seen = {};
  interviews.forEach(function (iv, idx) {
    var id = String(iv.id || ('I-' + (idx + 1)));
    var seg = norm(iv.segment) || 'unsegmented';
    segmentsSeen[seg] = (segmentsSeen[seg] || 0) + 1;
    var notes = Array.isArray(iv.notes) ? iv.notes : [];
    var mentionedHere = {};
    var added = 0;
    notes.forEach(function (n) {
      var t = norm(n.theme);
      if (!t) return;
      var sev = isNum(n.severity) ? Math.max(1, Math.min(3, Math.round(n.severity))) : null;
      if (!themes[t]) { themes[t] = { theme: t, interviews: [], severities: [], segments: {}, quotes: [], workarounds: [], wouldPay: 0, firstSeenAt: idx + 1 }; if (!seen[t]) { seen[t] = true; added++; } }
      var th = themes[t];
      if (!mentionedHere[t]) { mentionedHere[t] = true; th.interviews.push(id); th.segments[seg] = (th.segments[seg] || 0) + 1; }
      if (sev !== null) th.severities.push(sev);
      if (n.quote && th.quotes.length < 3) th.quotes.push({ id: id, text: String(n.quote) });
      if (n.workaround) th.workarounds.push(String(n.workaround));
      if (n.wouldPay === true) th.wouldPay++;
    });
    newPerInterview.push({ id: id, newThemes: added, themesRaised: Object.keys(mentionedHere).length });
  });
  var segCount = Object.keys(segmentsSeen).length;
  var rows = Object.keys(themes).map(function (k) {
    var t = themes[k];
    var count = t.interviews.length, share = count / N;
    var sev = t.severities.length ? t.severities.reduce(function (a, b) { return a + b; }, 0) / t.severities.length : null;
    var status = N < MIN_INTERVIEWS ? (count >= 2 ? 'emerging' : 'anecdote') : (share >= PATTERN_SHARE && count >= PATTERN_MIN ? 'pattern' : count >= 2 ? 'emerging' : 'anecdote');
    var topSeg = null, conc = null;
    if (segCount > 1) {
      var segs = Object.keys(t.segments).sort(function (a, b) { return t.segments[b] - t.segments[a]; });
      topSeg = segs[0]; conc = t.segments[topSeg] / count;
    }
    return { theme: t.theme, interviews: count, share: share, meanSeverity: sev, priority: sev !== null ? share * sev : share, status: status,
      segmentSpecific: conc !== null && conc >= SEGMENT_CONCENTRATION && count >= 2 ? topSeg : null, segments: t.segments,
      wouldPay: t.wouldPay, workarounds: t.workarounds.slice(0, 3), quotes: t.quotes, firstSeenAt: t.firstSeenAt };
  });
  rows.sort(function (a, b) { return b.priority - a.priority || b.interviews - a.interviews || a.theme.localeCompare(b.theme, 'en'); });
  var lastWindow = newPerInterview.slice(-SATURATION_WINDOW);
  var newInWindow = lastWindow.reduce(function (a, x) { return a + x.newThemes; }, 0);
  var saturated = N >= MIN_INTERVIEWS && N > SATURATION_WINDOW && newInWindow === 0;
  var patterns = rows.filter(function (r) { return r.status === 'pattern'; });
  var findings = [];
  var missingSev = rows.filter(function (r) { return r.meanSeverity === null; });
  if (missingSev.length) findings.push({ level: 'improve', id: 'no-severity', text: missingSev.length + ' theme' + (missingSev.length > 1 ? 's have' : ' has') + ' no severity coded, so ' + (missingSev.length > 1 ? 'they rank' : 'it ranks') + ' on frequency alone. Code 1 (annoying), 2 (costs time) or 3 (costs money or customers).' });
  var singletons = rows.filter(function (r) { return r.interviews === 1; }).length;
  if (rows.length && singletons / rows.length > 0.6 && N >= MIN_INTERVIEWS) findings.push({ level: 'improve', id: 'fragmented', text: singletons + ' of ' + rows.length + ' themes were raised once. Either the coding is too fine (merge near-duplicates) or the sample mixes people with different problems (check segments).' });
  var noSeg = segmentsSeen.unsegmented || 0;
  if (noSeg && segCount > 1) findings.push({ level: 'improve', id: 'unsegmented', text: noSeg + ' interview' + (noSeg > 1 ? 's have' : ' has') + ' no segment. Segment-specific themes cannot be seen without it.' });
  var verdict;
  if (N < MIN_INTERVIEWS) verdict = { level: 'too-few', text: N + ' interview' + (N === 1 ? '' : 's') + '. Below ' + MIN_INTERVIEWS + ' nothing here is a pattern yet; the emerging themes tell you what to probe next.' };
  else if (saturated && patterns.length) verdict = { level: 'enough', text: 'No new theme in the last ' + SATURATION_WINDOW + ' interviews and ' + patterns.length + ' pattern' + (patterns.length > 1 ? 's' : '') + ' across ' + N + '. Stop interviewing this segment and act on the top pattern.' };
  else if (saturated) verdict = { level: 'saturated-no-pattern', text: 'New themes have stopped appearing, but nothing reaches a pattern: the problems are spread thin. Either the segment is too broad, or the problem you are looking for is not theirs.' };
  else verdict = { level: 'keep-going', text: newInWindow + ' new theme' + (newInWindow === 1 ? '' : 's') + ' in the last ' + SATURATION_WINDOW + ' interviews. Keep going; re-run after every two or three.' };
  return { question: String(cfg.question || ''), interviews: N, segments: segmentsSeen, themes: rows, patterns: patterns.map(function (p) { return p.theme; }),
    saturation: { window: SATURATION_WINDOW, newThemesInWindow: newInWindow, saturated: saturated, perInterview: newPerInterview }, findings: findings, verdict: verdict,
    rules: { MIN_INTERVIEWS: MIN_INTERVIEWS, PATTERN_SHARE: PATTERN_SHARE, PATTERN_MIN: PATTERN_MIN, SATURATION_WINDOW: SATURATION_WINDOW, SEGMENT_CONCENTRATION: SEGMENT_CONCENTRATION } };
}

function run(cfg) { return synthesise(cfg); }
/* aaj:core:end */

/* ─────────────────────────── render ─────────────────────────── */
const pct = (v) => v == null ? '-' : Math.round(v * 100) + '%';
function render(r) {
  const L = [];
  L.push(`Themes across ${r.interviews} interviews${r.question ? ': ' + r.question : ''} (segments: ${Object.keys(r.segments).map((s) => s + ' ' + r.segments[s]).join(', ')})`);
  r.themes.forEach((t) => {
    L.push(`  ${sentenceCase(t.status).padEnd(8)} ${t.theme}: ${t.interviews} of ${r.interviews} (${pct(t.share)}), severity ${t.meanSeverity == null ? '-' : t.meanSeverity.toFixed(1)}, priority ${t.priority.toFixed(2)}${t.wouldPay ? ', ' + t.wouldPay + ' would pay' : ''}${t.segmentSpecific ? ', mostly ' + t.segmentSpecific : ''}`);
    if (t.quotes.length) L.push(`           "${t.quotes[0].text}" (${t.quotes[0].id})`);
    if (t.workarounds.length) L.push(`           workarounds: ${t.workarounds.join('; ')}`);
  });
  L.push('');
  L.push(`Saturation: ${r.saturation.perInterview.map((x) => x.id + ' +' + x.newThemes).join(', ')}; ${r.saturation.newThemesInWindow} new in the last ${r.saturation.window}${r.saturation.saturated ? ', saturated' : ''}`);
  r.findings.forEach((f) => L.push(`  ${f.level === 'fix' ? '!' : '-'} ${f.text}`));
  L.push(`${sentenceCase(r.verdict.level)}: ${r.verdict.text}`);
  return L.join('\n');
}

/* ─────────────────────────── cli ─────────────────────────── */
// Illustrative only: invented interviews for Fieldnote, an invented scheduling app.
function iv(id, segment, notes) { return { id, segment, notes: notes.map((n) => ({ theme: n[0], severity: n[1], quote: n[2], workaround: n[3], wouldPay: n[4] })) }; }
const DEMO = {
  question: 'Why do small contractors lose jobs they already won?',
  interviews: [
    iv('I-01', 'owner-operator', [['double booking', 3, 'Two crews showed up at the same house. Lost the second job.', 'whiteboard photo on WhatsApp', true], ['late invoices', 2, 'I invoice on Sundays, if I remember.'], ['no-shows', 2, null, 'text the night before']]),
    iv('I-02', 'owner-operator', [['double booking', 3, null, 'one person owns the calendar'], ['quoting takes too long', 2, 'A quote takes me an evening.']]),
    iv('I-03', 'small-crew', [['double booking', 2], ['no-shows', 3, 'A no-show is a wasted morning for two guys.', 'reminder call'], ['late invoices', 2]]),
    iv('I-04', 'small-crew', [['crew does not know the plan', 3, 'They call me at 7am to ask where they are going.', 'group text at 6:30'], ['no-shows', 2], ['double booking', 3, null, null, true]]),
    iv('I-05', 'small-crew', [['crew does not know the plan', 2], ['double booking', 3], ['parts not on the truck', 2, 'Second trip to the supplier kills the margin.']]),
    iv('I-06', 'owner-operator', [['late invoices', 3, 'Found $4k I never invoiced.', 'spreadsheet'], ['double booking', 2]]),
    iv('I-07', 'small-crew', [['crew does not know the plan', 3], ['no-shows', 1]]),
    iv('I-08', 'owner-operator', [['double booking', 3], ['quoting takes too long', 1]]),
  ],
};

function main() {
  const arg = process.argv[2] === '--demo' ? undefined : process.argv[2];
  if (arg === '--help' || arg === '-h') {
    console.log(require('fs').readFileSync(__filename, 'utf8').split('*/')[0].replace(/^#!.*\n/, '').replace(/^\/\*/, ''));
    process.exit(0);
  }
  let cfg;
  if (arg) {
    try { cfg = JSON.parse(arg); } catch (e) { console.error('error: Invalid JSON. Run --help for the schema.\n       ' + e.message); process.exit(1); }
    strictShapes(cfg, shapeRules());
  } else {
    cfg = DEMO;
    console.log('(no config, so a demo: eight invented interviews with contractors in two segments)\n');
  }
  try { console.log(render(run(cfg))); }
  catch (e) {
    if (!e.isInputError) throw e;
    console.error('error: ' + e.message);
    console.error('\nRun --help for the schema, or --demo for a worked example.');
    process.exit(1);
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
    ['interviews', 'list'],
    ['question', 'text'],
    ['interviews[]', 'object'],
    ['interviews[].id', 'text'],
    ['interviews[].notes', 'list'],
    ['interviews[].notes[]', 'object'],
    ['interviews[].notes[].quote', 'text'],
    ['interviews[].notes[].workaround', 'text'],
    ['interviews[].segment', 'text'],
    ['interviews[].notes[].theme', 'text']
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

module.exports = { run, synthesise, MIN_INTERVIEWS, PATTERN_SHARE, PATTERN_MIN, SATURATION_WINDOW, SEGMENT_CONCENTRATION };
