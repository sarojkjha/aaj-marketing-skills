#!/usr/bin/env node
/**
 * AAJ — incrementality
 * Designs holdout/geo tests (how big, how long) and reads them out
 * (incremental conversions, iROAS, significance, and whether the test was
 * ever powerful enough to detect the effect it was looking for).
 * No dependencies. Node 14+.
 *
 *   node resources/incrementality.js                                    # demo
 *   node resources/incrementality.js --baseline 2.5 --mde 15 --daily 4000
 *   node resources/incrementality.js --control-n 50000 --control-conv 1200 \
 *        --treat-n 50000 --treat-conv 1380 --spend 15000 --value 400
 *   node resources/incrementality.js --help
 *
 * Geo test with a weighted control (1.1.0): the spend runs in some regions and not in others.
 * Give each region's weekly results, oldest first, and name the test regions.
 *   node resources/incrementality.js --geo-demo      # Example Co., invented numbers
 *   node resources/incrementality.js '{ "geo": { "regions": [ { "name": "North", "weeks": [976, 961, ...] }, ... ],
 *                                               "test": ["North"], "testWeeks": 4 }, "mde": 15 }'
 * With every week before launch it designs the test: the weighted control, its dry runs, and the
 * smallest lift a test of "testWeeks" can detect. Add the weeks after launch and "preWeeks" (the
 * number of weeks before launch) and it reads the test: the lift, its interval and p-value, and,
 * with "value" and "spend", iROAS. The method and AAJ's choices are stated at the geo functions below.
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


// Standard normal quantiles for the values anyone actually uses. Hardcoded
// rather than approximated — fewer moving parts, no silent precision loss.
const Z_ALPHA = { 0.10: 1.6449, 0.05: 1.9600, 0.01: 2.5758 };   // two-tailed
const Z_POWER = { 0.80: 0.8416, 0.90: 1.2816, 0.95: 1.6449 };

const DEFAULTS = {
  baseline: 2.5,    // baseline conversion rate, %
  mde: 15,          // minimum detectable effect, % relative lift
  alpha: 0.05,
  power: 0.80,
  daily: 4000,      // total daily traffic available to split across both groups
  split: 50,        // % of traffic held out as control
  value: 400,       // value per conversion, $
  spend: null,      // channel spend over the test window, $
  controlN: null, controlConv: null, treatN: null, treatConv: null
};

const num = v => (typeof v === "number" ? v : parseFloat(v));

/** Abramowitz & Stegun 7.1.26 — plenty accurate for p-values. */
function erf(x) {
  const s = x < 0 ? -1 : 1; x = Math.abs(x);
  const p = 0.3275911, t = 1 / (1 + p * x);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t
                 - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return s * y;
}
const normalCdf = z => 0.5 * (1 + erf(z / Math.SQRT2));

// ── DESIGN ──────────────────────────────────────────────────────────────
function design(o) {
  const p1 = num(o.baseline) / 100;
  const p2 = p1 * (1 + num(o.mde) / 100);
  const za = Z_ALPHA[num(o.alpha)];
  const zb = Z_POWER[num(o.power)];

  // Two-proportion sample size, per group.
  const nPerGroup = Math.ceil(
    Math.pow(za + zb, 2) * (p1 * (1 - p1) + p2 * (1 - p2)) / Math.pow(p2 - p1, 2)
  );

  // Unequal splits cost you: the smaller group gates the test.
  const share = num(o.split) / 100;
  const controlDaily = num(o.daily) * share;
  const treatDaily = num(o.daily) * (1 - share);
  const limitingDaily = Math.min(controlDaily, treatDaily);
  const days = limitingDaily > 0 ? Math.ceil(nPerGroup / limitingDaily) : Infinity;

  // Only the lift held back is lost. The control group still converts at the
  // baseline rate through other routes; what the holdout forgoes is the extra
  // conversions the treatment would have added.
  const withheld = controlDaily * days * (p2 - p1);
  // No value per conversion given: no money figure, rather than one built on the default.
  const holdoutCost = o._noValue ? null : withheld * num(o.value);

  return { p1, p2, nPerGroup, totalN: nPerGroup * 2, controlDaily, treatDaily, days, holdoutCost, withheld };
}

// ── READOUT ─────────────────────────────────────────────────────────────
function readout(o) {
  const n1 = num(o.controlN), c1 = num(o.controlConv);
  const n2 = num(o.treatN),   c2 = num(o.treatConv);
  const p1 = c1 / n1, p2 = c2 / n2;

  const lift = p1 > 0 ? (p2 - p1) / p1 : Infinity;

  // Two-proportion z-test.
  const pPool = (c1 + c2) / (n1 + n2);
  const se = Math.sqrt(pPool * (1 - pPool) * (1 / n1 + 1 / n2));
  const z = se > 0 ? (p2 - p1) / se : 0;
  const pValue = 2 * (1 - normalCdf(Math.abs(z)));

  // Confidence interval on the absolute difference.
  const seDiff = Math.sqrt(p1 * (1 - p1) / n1 + p2 * (1 - p2) / n2);
  const za = Z_ALPHA[num(o.alpha)];
  const ciLow = (p2 - p1) - za * seDiff;
  const ciHigh = (p2 - p1) + za * seDiff;

  // Incremental conversions: what the treatment group would have produced at
  // the control rate, subtracted from what it actually produced.
  const counterfactual = n2 * p1;
  const incremental = c2 - counterfactual;
  const incrementalValue = o._noValue ? null : incremental * num(o.value);
  const iRoas = incrementalValue != null && o.spend != null && num(o.spend) > 0 ? incrementalValue / num(o.spend) : null;
  const iCac = incremental > 0 && o.spend != null ? num(o.spend) / incremental : null;

  // Was the test ever able to answer the question? The smallest relative lift
  // this sample could reliably find, compared against the lift you'd care
  // about (--mde). Comparing against the *observed* lift would be wrong: a
  // huge test that finds a tiny effect is well powered, not underpowered.
  const zb = Z_POWER[num(o.power)];
  const detectableAbs = (za + zb) * Math.sqrt(2 * p1 * (1 - p1) / Math.min(n1, n2));
  const detectableRel = p1 > 0 ? detectableAbs / p1 : Infinity;
  // No --mde given: there is no target to compare against, so no inconclusive
  // verdict is made. The smallest detectable lift is still reported.
  const careAbout = o.mde == null ? null : num(o.mde) / 100;
  const underpowered = careAbout != null && detectableRel > careAbout && pValue >= num(o.alpha);

  return {
    p1, p2, lift, z, pValue, ciLow, ciHigh,
    counterfactual, incremental, incrementalValue, iRoas, iCac,
    detectableRel, careAbout, underpowered
  };
}

/* aaj:geo:begin: copied verbatim into any AAJ tool that runs the geo test */
// ── GEO TEST WITH A WEIGHTED CONTROL (1.1.0) ────────────────────────────
// A geo test runs the spend in some regions and not in others. No single region is a fair
// control for another, so the control is a weighted mix of the regions left out: the weights are
// zero or more, add up to one, and are chosen so the mix tracks the test regions' weekly results
// before launch as closely as possible. That is the synthetic control of Abadie, Diamond and
// Hainmueller (Journal of the American Statistical Association 105(490), 2010,
// doi.org/10.1198/jasa.2009.ap08746). Two things here are AAJ's own choices, not theirs:
//   1. Each region is read as an index of its own average before launch (week / average), so a
//      large test region can be matched by smaller ones. The control tracks how the test regions
//      move, and is scaled to their level.
//   2. The yardstick for a lift is the design's own dry runs before launch (geoDryRuns, below):
//      a t-test of the lift against how far the same design's reading wandered when nothing
//      changed. The fit's own weeks are not used for it: a control fitted to them flatters itself.
const GEO_MIN_PRE = 8;          // weeks before launch: AAJ's floor
const GEO_MAX_WEEKS = 260;      // five years of weeks before launch
const GEO_MAX_TEST_WEEKS = 52;
const GEO_MIN_REGIONS = 3;      // one test region and two controls
const GEO_MAX_REGIONS = 30;
const GEO_MIN_DF = 3;           // dry-run windows that fit end to end before launch: AAJ's floor
const GEO_DEFAULT_TEST_WEEKS = 4;
const GEO_NAME_MAX = 40;
const GEO_RIDGE = 1e-9;         // breaks ties only: of weights that fit equally well, the most evenly spread are kept
const GEO_EXACT = 1e-9;         // dry runs off by under a billionth of the expected results: an exact match

// ln of the gamma function, Lanczos (g = 7, 9 terms), for the incomplete beta below.
function lnGamma(z) {
  const g = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059,
    12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - lnGamma(1 - z);
  z -= 1;
  let x = g[0];
  for (let i = 1; i < 9; i++) x += g[i] / (z + i);
  const t = z + 7.5;
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(x);
}
// The regularized incomplete beta function I_x(a, b), by its continued fraction (modified Lentz).
function betaInc(a, b, x) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const front = Math.exp(lnGamma(a + b) - lnGamma(a) - lnGamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  const cf = (a, b, x) => {
    const tiny = 1e-300;
    let c = 1, d = 1 - (a + b) * x / (a + 1);
    if (Math.abs(d) < tiny) d = tiny;
    d = 1 / d;
    let h = d;
    for (let m = 1; m <= 300; m++) {
      const m2 = 2 * m;
      let aa = m * (b - m) * x / ((a - 1 + m2) * (a + m2));
      d = 1 + aa * d; if (Math.abs(d) < tiny) d = tiny;
      c = 1 + aa / c; if (Math.abs(c) < tiny) c = tiny;
      d = 1 / d; h *= d * c;
      aa = -(a + m) * (a + b + m) * x / ((a + m2) * (a + 1 + m2));
      d = 1 + aa * d; if (Math.abs(d) < tiny) d = tiny;
      c = 1 + aa / c; if (Math.abs(c) < tiny) c = tiny;
      d = 1 / d;
      const del = d * c;
      h *= del;
      if (Math.abs(del - 1) < 1e-15) break;
    }
    return h;
  };
  return x < (a + 1) / (a + b + 2) ? front * cf(a, b, x) / a : 1 - front * cf(b, a, 1 - x) / b;
}
// The chance of a t at least this far from zero, either side, on df degrees of freedom.
const tTail = (t, df) => (Math.abs(t) === Infinity ? 0 : !(Math.abs(t) > 0) ? 1 : betaInc(df / 2, 0.5, df / (df + t * t)));
// The t whose two-sided tail is p: 200 halvings of 0 to 1,000,000, so the same p and df always give the same t.
function tQuantile(p, df) {
  let lo = 0, hi = 1e6;
  for (let i = 0; i < 200; i++) { const mid = (lo + hi) / 2; if (tTail(mid, df) > p) lo = mid; else hi = mid; }
  return (lo + hi) / 2;
}

// Solves A x = b by Gaussian elimination with partial pivoting.
function geoSolve(A, b) {
  const n = b.length, M = A.map((row, i) => row.concat([b[i]]));
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
    if (piv !== col) { const tmp = M[piv]; M[piv] = M[col]; M[col] = tmp; }
    const d = M[col][col];
    for (let r = col + 1; r < n; r++) {
      const f = M[r][col] / d;
      if (f !== 0) for (let k = col; k <= n; k++) M[r][k] -= f * M[col][k];
    }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let v = M[r][n];
    for (let k = r + 1; k < n; k++) v -= M[r][k] * x[k];
    x[r] = v / M[r][r];
  }
  return x;
}

// The weights, zero or more and adding to one, with the smallest sum over weeks of
// (y − X w)². X is weeks by regions. An active-set search: it solves the regions carrying
// weight exactly, drops one whose weight would go below zero, adds the one that would help most,
// and stops when neither is left. No random start and no step size, so the same weeks always
// give the same weights.
function geoWeights(X, y) {
  const T = y.length, J = X[0].length, G = [], c = new Array(J).fill(0);
  for (let i = 0; i < J; i++) G.push(new Array(J).fill(0));
  for (let t = 0; t < T; t++) for (let i = 0; i < J; i++) {
    c[i] += X[t][i] * y[t];
    for (let j = i; j < J; j++) G[i][j] += X[t][i] * X[t][j];
  }
  let trace = 0;
  for (let i = 0; i < J; i++) { trace += G[i][i]; for (let j = 0; j < i; j++) G[i][j] = G[j][i]; }
  const ridge = GEO_RIDGE * trace / J + 1e-12;
  for (let i = 0; i < J; i++) G[i][i] += ridge;
  const tol = 1e-10 * (trace / J + 1e-12);
  let start = 0;
  for (let j = 1; j < J; j++) if (0.5 * G[j][j] - c[j] < 0.5 * G[start][start] - c[start]) start = j;
  let free = [start];
  const w = new Array(J).fill(0);
  w[start] = 1;
  for (let it = 0; it < 200 * J + 200; it++) {
    const m = free.length, A = [], b = [];
    for (let a = 0; a < m; a++) { A.push(free.map(f => G[free[a]][f]).concat([1])); b.push(c[free[a]]); }
    A.push(new Array(m).fill(1).concat([0])); b.push(1);
    const sol = geoSolve(A, b), mu = sol[m];
    let alpha = 1, out = -1;
    for (let a = 0; a < m; a++) {
      const z = sol[a], cur = w[free[a]];
      if (z < 0 && cur - z > 0) { const step = cur / (cur - z); if (step < alpha) { alpha = step; out = a; } }
    }
    for (let a = 0; a < m; a++) w[free[a]] += alpha * (sol[a] - w[free[a]]);
    if (out >= 0) { w[free[out]] = 0; free.splice(out, 1); continue; }
    let worst = -tol, add = -1;
    for (let i = 0; i < J; i++) {
      if (free.indexOf(i) >= 0) continue;
      let g = mu - c[i];
      for (let a = 0; a < free.length; a++) g += G[i][free[a]] * w[free[a]];
      if (g < worst) { worst = g; add = i; }
    }
    if (add < 0) break;
    free.push(add);
    free.sort((p, q) => p - q);
  }
  for (let i = 0; i < J; i++) if (!(w[i] > 1e-12)) w[i] = 0;
  return w;
}

// Fits the weighted control on weeks [0, fitWeeks) of the test regions' total and the controls.
// Returns null when a region has no results in those weeks, so it has no average to index on.
function geoFit(test, controls, fitWeeks) {
  const mean = s => { let v = 0; for (let t = 0; t < fitWeeks; t++) v += s[t]; return v / fitWeeks; };
  const level = mean(test), levels = controls.map(mean);
  if (!(level > 0) || !levels.every(v => v > 0)) return null;
  const X = [], y = [];
  for (let t = 0; t < fitWeeks; t++) { X.push(controls.map((s, j) => s[t] / levels[j] - 1)); y.push(test[t] / level - 1); }
  const weights = geoWeights(X, y);
  const expected = test.map((_, t) => { let v = 0; for (let j = 0; j < controls.length; j++) if (weights[j] > 0) v += weights[j] * controls[j][t] / levels[j]; return level * v; });
  let sse = 0;
  for (let t = 0; t < fitWeeks; t++) sse += Math.pow(test[t] - expected[t], 2);
  return { level, weights, expected, fitWeeks, miss: Math.sqrt(sse / fitWeeks) };   // miss: the typical weekly gap before launch, in results
}

// Dry runs: the same design read where nothing changed. For every window of n weeks before launch
// with at least GEO_MIN_PRE weeks ahead of it, the control is fitted to the weeks ahead of the
// window only, and the window is read as if it were the test. The lifts it "finds" are how far
// this design's reading wanders by chance: weeks that move together, regions that drift apart,
// and a control fitted too closely to its own weeks all show up in them, which they would not in
// the fit's own weeks. Their spread is the yardstick for a real lift (root mean square, about
// zero, the true lift in every one). Windows overlap, so the degrees of freedom are the windows
// that fit end to end, not the count. fits caches a fit by its number of weeks.
function geoDryRuns(test, controls, pre, n, fits) {
  const lifts = [];
  for (let c = GEO_MIN_PRE; c + n <= pre; c++) {
    if (fits[c] === undefined) fits[c] = geoFit(test, controls, c);
    const fit = fits[c];
    if (!fit) continue;
    let observed = 0, expected = 0;
    for (let t = c; t < c + n; t++) { observed += test[t]; expected += fit.expected[t]; }
    if (expected > 0) lifts.push(observed / expected - 1);
  }
  const out = { n, count: lifts.length, df: Math.min(lifts.length, Math.floor((pre - GEO_MIN_PRE) / n)) };
  if (!lifts.length) return out;
  let ss = 0, worst = 0;
  lifts.forEach(v => { ss += v * v; if (Math.abs(v) > Math.abs(worst)) worst = v; });
  out.spread = Math.sqrt(ss / lifts.length);
  out.worst = worst;
  out.exact = out.spread <= GEO_EXACT;
  return out;
}
// Can a test be read against these dry runs, and if not, why not.
const geoReadable = dry => (dry.df < GEO_MIN_DF ? 'weeks' : dry.exact ? 'exact' : null);

// The whole geo test: g is a checked input (see geoCheck). alpha is the two-sided chance of a false
// alarm, power the chance of seeing a lift that is there.
function geoTest(g, alpha, power) {
  const isTest = g.regions.map(r => g.test.indexOf(r.name) >= 0);
  const weeks = g.regions[0].weeks.length, pre = g.preWeeks, after = weeks - pre;
  const test = [];
  for (let t = 0; t < weeks; t++) { let v = 0; g.regions.forEach((r, i) => { if (isTest[i]) v += r.weeks[t]; }); test.push(v); }
  const controlRegions = g.regions.filter((_, i) => !isTest[i]), controls = controlRegions.map(r => r.weeks);
  const fits = {}, fit = geoFit(test, controls, pre), n = after > 0 ? after : g.testWeeks;
  const dry = geoDryRuns(test, controls, pre, n, fits), why = geoReadable(dry);
  const out = { design: after === 0, preWeeks: pre, afterWeeks: after, testWeeks: n, test, fit, dry, readable: !why, why,
    controls: controlRegions.map((r, j) => ({ name: r.name, weight: fit.weights[j] })) };
  const tCrit = !why ? tQuantile(alpha, dry.df) : null, tPower = !why ? tQuantile(2 * (1 - power), dry.df) : null;
  if (after > 0) {
    // After launch: the gap between the test regions and their weighted control.
    let observed = 0, expected = 0;
    for (let t = pre; t < weeks; t++) { observed += test[t]; expected += fit.expected[t]; }
    const d = out.read = { observed, expected, incremental: observed - expected, lift: expected > 0 ? observed / expected - 1 : null };
    if (!why && d.lift != null) {
      d.t = d.lift / dry.spread;
      d.pValue = tTail(d.t, dry.df);
      d.ciLow = d.incremental - tCrit * dry.spread * expected;
      d.ciHigh = d.incremental + tCrit * dry.spread * expected;
      d.detectable = (tCrit + tPower) * dry.spread;
    } else if (!why) { out.readable = false; out.why = 'empty'; }
    return out;
  }
  // Before launch: what a test of the planned length could see, and the shortest that sees "mde".
  if (!why) out.detectable = (tCrit + tPower) * dry.spread;
  if (g.mde != null) {
    out.weeksForMde = null;
    for (let k = 1; k <= GEO_MAX_TEST_WEEKS && GEO_MIN_PRE + k <= pre; k++) {
      const d = k === n ? dry : geoDryRuns(test, controls, pre, k, fits);
      if (geoReadable(d)) continue;
      if ((tQuantile(alpha, d.df) + tQuantile(2 * (1 - power), d.df)) * d.spread <= g.mde) { out.weeksForMde = k; break; }
    }
  }
  return out;
}

// Checks a geo input and returns it cleaned, or throws an Error whose message says what to fix.
function geoCheck(g, top) {
  const bad = m => { throw new Error(m); };
  const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
  const whole = v => typeof v === 'number' && Number.isFinite(v) && v === Math.floor(v);
  if (!isObj(g)) bad('"geo" must be an object with "regions" and "test".');
  const extra = Object.keys(g).filter(k => ['regions', 'test', 'preWeeks', 'testWeeks'].indexOf(k) < 0);
  if (extra.length) bad('Unrecognised field' + (extra.length > 1 ? 's' : '') + ' in "geo": ' + extra.map(k => '"' + k + '"').join(', ') + '. Expected: regions, test, preWeeks, testWeeks.');
  if (!Array.isArray(g.regions) || g.regions.length < GEO_MIN_REGIONS || g.regions.length > GEO_MAX_REGIONS) bad('"geo.regions" must list ' + GEO_MIN_REGIONS + ' to ' + GEO_MAX_REGIONS + ' regions: at least one test region and two controls.');
  const names = [];
  let weeks = null;
  const regions = g.regions.map((r, i) => {
    const at = '"geo.regions[' + (i + 1) + ']"';
    if (!isObj(r)) bad(at + ' must be an object with "name" and "weeks".');
    const more = Object.keys(r).filter(k => k !== 'name' && k !== 'weeks');
    if (more.length) bad('Unrecognised field' + (more.length > 1 ? 's' : '') + ' in ' + at + ': ' + more.map(k => '"' + k + '"').join(', ') + '. Expected: name, weeks.');
    if (typeof r.name !== 'string' || !r.name.trim() || r.name.trim().length > GEO_NAME_MAX) bad(at + ' needs a "name" of 1 to ' + GEO_NAME_MAX + ' characters.');
    const name = r.name.trim();
    if (names.indexOf(name) >= 0) bad('The region "' + name + '" is listed twice.');
    names.push(name);
    if (!Array.isArray(r.weeks) || !r.weeks.length) bad('"' + name + '" needs "weeks": its result for each week, oldest first.');
    r.weeks.forEach((v, t) => { if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) bad('"' + name + '" week ' + (t + 1) + ' must be a number, 0 or more (got ' + JSON.stringify(v) + ').'); });
    if (weeks == null) weeks = r.weeks.length;
    else if (r.weeks.length !== weeks) bad('Every region needs the same number of weeks: "' + names[0] + '" has ' + weeks + ' and "' + name + '" has ' + r.weeks.length + '.');
    return { name, weeks: r.weeks.slice() };
  });
  if (!Array.isArray(g.test) || !g.test.length) bad('"geo.test" must list the test regions by name, at least one.');
  const test = g.test.map(n => {
    if (typeof n !== 'string' || names.indexOf(n.trim()) < 0) bad('The test region ' + JSON.stringify(n) + ' is not in "geo.regions".');
    return n.trim();
  });
  test.forEach((n, i) => { if (test.indexOf(n) !== i) bad('The test region "' + n + '" is listed twice.'); });
  if (names.length - test.length < 2) bad('The test regions leave ' + (names.length - test.length) + ' control region' + (names.length - test.length === 1 ? '' : 's') + '. A weighted control needs at least two.');
  let pre = weeks;
  if (g.preWeeks !== undefined) {
    if (!whole(g.preWeeks)) bad('"geo.preWeeks" must be a whole number of weeks (got ' + JSON.stringify(g.preWeeks) + ').');
    pre = g.preWeeks;
  }
  if (pre > weeks) bad('"geo.preWeeks" is ' + pre + ', but the regions have ' + weeks + ' weeks.');
  if (pre < GEO_MIN_PRE) bad('A geo test needs at least ' + GEO_MIN_PRE + ' weeks before launch (AAJ\'s floor); ' + (g.preWeeks !== undefined ? '"geo.preWeeks" is ' + pre : 'the regions have ' + weeks) + '.');
  if (pre > GEO_MAX_WEEKS) bad('At most ' + GEO_MAX_WEEKS + ' weeks before launch are read (got ' + pre + ').');
  if (weeks - pre > GEO_MAX_TEST_WEEKS) bad('At most ' + GEO_MAX_TEST_WEEKS + ' weeks after launch are read (got ' + (weeks - pre) + ').');
  let testWeeks = null;
  if (weeks === pre) {
    testWeeks = GEO_DEFAULT_TEST_WEEKS;
    if (g.testWeeks !== undefined) {
      if (!whole(g.testWeeks) || g.testWeeks < 1 || g.testWeeks > GEO_MAX_TEST_WEEKS) bad('"geo.testWeeks" must be a whole number from 1 to ' + GEO_MAX_TEST_WEEKS + ' (got ' + JSON.stringify(g.testWeeks) + ').');
      testWeeks = g.testWeeks;
    }
    if (top.spend != null) bad('"spend" belongs to a read-out: give the weeks after launch as well, and "geo.preWeeks".');
  } else if (g.testWeeks !== undefined) bad('"geo.testWeeks" plans a test before launch. With weeks after launch in the data, leave it out: they are counted from "geo.preWeeks".');
  const sum = s => { let v = 0; for (let t = 0; t < pre; t++) v += s[t]; return v; };
  regions.forEach(r => { if (test.indexOf(r.name) < 0 && !(sum(r.weeks) > 0)) bad('"' + r.name + '" has no results before launch, so it cannot be part of a control. Leave it out.'); });
  if (!(regions.filter(r => test.indexOf(r.name) >= 0).reduce((v, r) => v + sum(r.weeks), 0) > 0)) bad('The test regions have no results before launch, so there is nothing to match.');
  if (top.mde != null && !(top.mde > 0)) bad('"mde" must be greater than zero.');
  if (top.value != null && top.value < 0) bad('"value" cannot be negative.');
  if (top.spend != null && top.spend < 0) bad('"spend" cannot be negative.');
  return { regions, test, preWeeks: pre, testWeeks, mde: top.mde != null ? top.mde / 100 : null };
}
// ── The geo test in words. Lines only, so a tool prints exactly what the engine prints.
function geoFig(v) {
  const a = Math.abs(v), whole = Math.abs(a - Math.round(a)) < 5e-7;
  // Whole numbers in full, others to one decimal; under 1, to three significant figures, so a small result is not printed as 0.0.
  const body = whole ? Math.round(a).toLocaleString('en-US') : a < 0.95 ? a.toLocaleString('en-US', { maximumSignificantDigits: 3 })
    : a.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  return (v < 0 && body !== '0' && body !== '0.0' ? '−' : '') + body;
}
function geoPct(v) {
  const body = (Math.abs(v) * 100).toFixed(1);
  return (v < 0 && Number(body) !== 0 ? '−' : '') + body + '%';
}
const geoSigned = v => (geoPct(v).charAt(0) === '−' ? '' : '+') + geoPct(v);
const geoMoney = n => (Math.round(n) < 0 ? '−$' : '$') + Math.abs(Math.round(n)).toLocaleString('en-US');
const geoP = p => (p < 0.0001 ? '<0.0001' : p.toFixed(4));
// Wraps words to 76 characters; lines after the first are indented under the first one's text.
function geoWrap(first, text, indent) {
  const lines = [], pad = ' '.repeat(indent == null ? first.length : indent);
  let line = first;
  text.split(' ').forEach(word => {
    if (line.length + word.length + 1 > 76 && line.trim().length && line !== first) { lines.push(line); line = pad + word; }
    else line += (line === first || line === pad ? '' : ' ') + word;
  });
  lines.push(line);
  return lines;
}
// The weighted control as rows: [label, value]. Regions with weight first, largest first.
function geoControlRows(r) {
  const fit = r.fit, used = r.controls.filter(c => c.weight > 0).sort((a, b) => b.weight - a.weight);
  const unused = r.controls.filter(c => !(c.weight > 0)).map(c => c.name);
  const rows = used.map(c => [c.name, c.weight < 0.0005 ? 'under 0.1%' : geoPct(c.weight)]);
  if (unused.length) rows.push(['No weight', unused.join(', ')]);
  rows.push(['Fit before launch', fit.miss <= GEO_EXACT * fit.level ? 'exact: the control matches every week'
    : 'within ±' + geoPct(fit.miss / fit.level) + ' of a week, typically (' + geoFig(fit.miss) + ' results)']);
  return { head: 'Weighted control', width: Math.max(24, used.reduce((m, c) => Math.max(m, c.name.length + 2), 0)), rows };
}
const geoWeeks = n => n + ' week' + (n === 1 ? '' : 's');
// The longest test these weeks before launch can dry-run GEO_MIN_DF times end to end.
const geoLongest = pre => Math.min(GEO_MAX_TEST_WEEKS, Math.floor((pre - GEO_MIN_PRE) / GEO_MIN_DF));
function geoWhyNot(r) {
  const n = r.testWeeks, longest = geoLongest(r.preWeeks);
  if (r.why === 'exact') return 'In every dry run the weighted control matched the test regions exactly, so there is no chance drift to set a lift against. Real regions never match exactly: check that the same figures are not listed under two names, and that the weeks are not all alike.';
  if (r.why === 'empty') return 'The weighted control expects no results in the weeks after launch, so a lift has no base.';
  if (Math.floor((r.preWeeks - GEO_MIN_PRE) / n) >= GEO_MIN_DF) return 'Only ' + r.dry.count + ' of the windows of ' + geoWeeks(n) + ' before launch can be dry-run, and AAJ\'s floor is ' + GEO_MIN_DF + '. In the others a region has no results in the weeks ahead to index on, or the control expects none. Leave out regions with long runs of zero.';
  return 'A test of ' + geoWeeks(n) + ' needs ' + (GEO_MIN_PRE + GEO_MIN_DF * n) + ' weeks before launch: the first ' + GEO_MIN_PRE + ' to fit the control, then ' + GEO_MIN_DF + ' windows of ' + geoWeeks(n) +
    ' to dry-run it (AAJ\'s floors). These regions have ' + r.preWeeks + '. Give more weeks before launch' +
    (longest >= 1 ? ', or ' + (r.design ? 'plan' : 'read') + ' a test of ' + (longest === 1 ? '1 week' : longest + ' weeks or less') + '.' : '.');
}
function geoDrySection(r) {
  const d = r.dry;
  return { head: 'Dry runs before launch', width: 24,
    lead: ['The same design, read on ' + (d.count === 1 ? 'the one window' : 'each of the ' + d.count + ' windows') + ' of ' + geoWeeks(d.n) + ' before launch that ' + (d.count === 1 ? 'has' : 'have') + ' ' + GEO_MIN_PRE +
      ' or more weeks ahead of ' + (d.count === 1 ? 'it' : 'them') + ', fitted only to the weeks ahead, when nothing changed:'],
    rows: [['Typical false lift', d.exact ? 'none' : '±' + geoPct(d.spread)], ['Largest', d.exact ? 'none' : geoSigned(d.worst)], ['Windows end to end', d.df + '  (the degrees of freedom)']] };
}

// The verdict, as the report's first line and for a tool to show: { kind, label, text }.
function geoVerdict(g, r, o) {
  if (r.design) {
    const n = r.testWeeks + '-week test';
    if (!r.readable) return { kind: 'not-ready', label: 'Not ready', text: 'a test of this design could not be told from chance yet.' };
    if (g.mde == null) return { kind: 'sized', label: 'Sized', text: 'a ' + n + ' can detect a lift of ' + geoPct(r.detectable) + ' or more.' };
    if (r.detectable <= g.mde) return { kind: 'ready', label: 'Ready', text: 'a ' + n + ' can detect the ' + geoPct(g.mde) + ' lift you would act on.' };
    return { kind: 'too-weak', label: 'Too weak', text: 'a ' + n + ' detects ' + geoPct(r.detectable) + ' or more, and you would act on ' + geoPct(g.mde) + '.' };
  }
  const d = r.read, sig = r.readable && d.pValue < o.alpha;
  if (!r.readable) return { kind: 'no-read', label: 'No read', text: 'the lift below cannot be told from chance drift.' };
  if (g.mde != null && d.detectable > g.mde && !sig) return { kind: 'inconclusive', label: 'Inconclusive', text: 'the test was never able to detect the lift you would act on.' };
  if (sig && d.incremental > 0) return { kind: 'incremental', label: 'Incremental', text: 'the test regions beat their weighted control at the chosen confidence level.' };
  if (sig) return { kind: 'negative', label: 'Negative', text: 'the test regions fell behind their weighted control, significantly.' };
  return { kind: 'not-significant', label: 'Not significant', text: 'the gap is within what this design reads by chance.' };
}

// The whole result as sections, so the report below and a tool's page print the same words.
// A section is { head, lead: [paragraphs], width, rows: [[label, value]], table, paras: [paragraphs] }.
function geoSections(g, r, o) {
  const S = [], fit = r.fit, dry = r.dry, conf = (1 - o.alpha) * 100 + '%', verdict = geoVerdict(g, r, o);
  const json = { mode: r.design ? 'geo-design' : 'geo-readout', testRegions: g.test, preWeeks: r.preWeeks };
  const tail = () => {
    json.weights = r.controls.map(c => ({ region: c.name, weight: +c.weight.toFixed(4) }));
    json.fitMissPct = +(fit.miss / fit.level * 100).toFixed(2);
    json.dryRuns = !dry.count ? null : { windows: dry.count, weeksEach: dry.n, typicalFalseLiftPct: +(dry.spread * 100).toFixed(2),
      largestFalseLiftPct: +(dry.worst * 100).toFixed(2), degreesOfFreedom: dry.df };
    json.readable = r.readable;
    json.verdict = verdict.kind;
  };
  const top = [['Test regions', g.test.join(', ') + '  (' + g.test.length + ' of ' + g.regions.length + ' regions)'], ['Weeks before launch', String(r.preWeeks)]];
  S.push({ paras: [verdict.label + ': ' + verdict.text] });
  if (r.design) {
    top.push(['Results a week', geoFig(fit.level) + ' in the test regions, on average']);
    S.push({ width: 24, rows: top });
    S.push(geoControlRows(r));
    json.testWeeks = r.testWeeks;
    tail();
    if (dry.count) S.push(geoDrySection(r));
    const see = { head: 'What a ' + r.testWeeks + '-week test can see', width: 30, rows: [], paras: [] };
    if (!r.readable) { see.paras.push('Nothing yet. ' + geoWhyNot(r)); json.detectableLiftPct = null; }
    else {
      see.rows.push(['Smallest lift it can detect', geoPct(r.detectable) + '  (about ' + geoFig(r.detectable * fit.level * r.testWeeks) + ' results over ' + geoWeeks(r.testWeeks) + ')']);
      see.rows.push(['Confidence / power', conf + ' / ' + o.power * 100 + '%']);
      json.detectableLiftPct = +(r.detectable * 100).toFixed(2);
    }
    if (g.mde != null) {
      const longest = geoLongest(r.preWeeks);
      if (r.weeksForMde != null) {
        see.rows.push(['A lift of ' + geoPct(g.mde) + ' needs', geoWeeks(r.weeksForMde)]);
        if (r.weeksForMde < r.testWeeks) see.paras.push('A shorter test counts only the lift that shows up inside it. Keep the longer one if the spend takes weeks to work.');
      }
      else if (longest >= 1) see.paras.push('A lift of ' + geoPct(g.mde) + ' is not reached by any test length these weeks can dry-run (' + (longest === 1 ? '1 week' : '1 to ' + longest + ' weeks') + '). Steadier regions, more of them, or a bigger change would be needed.');
      json.weeksForMde = r.weeksForMde;
    }
    S.push(see);
    // The next step is given only for a design worth launching: not one too weak for the lift to act on.
    if (verdict.kind === 'ready' || verdict.kind === 'sized') S.push({ paras: ['Launch in the test regions only, change nothing else in any region, and run the full ' + geoWeeks(r.testWeeks) + '. Then add the weeks after launch to the same data and set "preWeeks" to ' + r.preWeeks + ' to read the test.'] });
  } else {
    const d = r.read, sig = r.readable && d.pValue < o.alpha, under = verdict.kind === 'inconclusive';
    top.push(['Weeks after launch', String(r.afterWeeks)]);
    S.push({ width: 24, rows: top });
    S.push(geoControlRows(r));
    const lift = { head: 'Lift over the ' + geoWeeks(r.afterWeeks) + ' after launch', width: 28, rows: [
      ['Expected without the spend', geoFig(d.expected) + '  (the weighted control)'], ['Actually observed', geoFig(d.observed)], ['Incremental', geoFig(d.incremental)],
      ['Lift', d.lift == null ? 'not defined: the control expects no results' : geoPct(d.lift)]] };
    if (r.readable) lift.rows.push([conf + ' CI on incremental', geoFig(d.ciLow) + ' to ' + geoFig(d.ciHigh)]);
    S.push(lift);
    if (dry.count) S.push(geoDrySection(r));
    const signif = { head: 'Significance', width: 24, rows: [], paras: [] };
    if (!r.readable) signif.paras.push('Not tested. ' + geoWhyNot(r));
    else {
      signif.rows.push(['t (lift / false lift)', (d.t < 0 ? '−' : '') + Math.abs(d.t).toFixed(2) + ' on ' + dry.df + ' degrees of freedom']);
      signif.rows.push(['p-value', geoP(d.pValue) + '   ' + (sig ? 'significant' : 'not significant')]);
      signif.paras.push('Smallest lift this test could detect: ' + geoPct(d.detectable));
    }
    S.push(signif);
    const value = o.value != null ? d.incremental * o.value : null;
    const iRoas = value != null && o.spend != null && o.spend > 0 ? value / o.spend : null;
    const iCac = o.spend != null && o.spend > 0 && d.incremental > 0 ? o.spend / d.incremental : null;
    const money = { head: 'Incrementality', width: 24, rows: [['Incremental value', value == null ? 'not shown: no value per result was given ("value")' : geoMoney(value)]], paras: [] };
    if (iRoas != null) money.rows.push(['iROAS', (iRoas < 0 ? '−' : '') + Math.abs(iRoas).toFixed(2) + 'x   (spend ' + geoMoney(o.spend) + ')']);
    if (o.spend != null && o.spend > 0) money.rows.push(['Incremental CAC', iCac != null ? geoMoney(iCac) : 'n/a']);
    if (!r.readable && (value != null || iCac != null)) money.paras.push('Untested: these rest on a lift that cannot be told from chance.');
    else if (!sig && (value != null || iCac != null)) money.paras.push('Not significant: these rest on a gap this design reads by chance.');
    S.push(money);
    const table = [];
    for (let t = r.preWeeks; t < r.preWeeks + r.afterWeeks; t++) {
      const gapText = geoFig(r.test[t] - fit.expected[t]);
      table.push({ week: String(t + 1), observed: geoFig(r.test[t]), expected: geoFig(fit.expected[t]), gap: (gapText.charAt(0) === '−' ? '' : '+') + gapText });
    }
    S.push({ head: 'Week by week after launch', table });
    const notes = [];
    if (under) notes.push('Read this carefully: this test could only detect a lift of ' + geoPct(d.detectable) + ' or more, and you said you would act on ' + geoPct(g.mde) + ' ("mde"). "Not significant" here means the test was too short or the regions too unsteady, not that the channel does not work.');
    else if (r.readable && g.mde == null) notes.push('No "mde" was given, so no verdict is made on whether the test was big enough. It could detect a lift of ' + geoPct(d.detectable) + ' or more; give "mde" with the lift you would act on.');
    else if (r.readable && !sig) notes.push('The test could detect a lift of ' + geoPct(d.detectable) + ' and found nothing at that level. That is a real result, not a failed test: treat this channel\'s attributed results as suspect until proven otherwise.');
    notes.push('The read assumes the regions differed only by the spend: no price change, promotion or outage in some regions and not others, and no buyers crossing from one region to another.');
    S.push({ paras: notes });
    json.afterWeeks = r.afterWeeks;
    tail();
    Object.assign(json, { expected: +d.expected.toFixed(2), observed: +d.observed.toFixed(2), incremental: +d.incremental.toFixed(2),
      liftPct: d.lift == null ? null : +(d.lift * 100).toFixed(2),
      ciLow: r.readable ? +d.ciLow.toFixed(2) : null, ciHigh: r.readable ? +d.ciHigh.toFixed(2) : null,
      t: r.readable ? +d.t.toFixed(4) : null, pValue: r.readable ? +d.pValue.toFixed(5) : null,
      significant: r.readable ? sig : null, underpowered: under,
      smallestDetectableLiftPct: r.readable ? +(d.detectable * 100).toFixed(2) : null,
      incrementalValue: value == null ? null : Math.round(value), iRoas: iRoas != null ? +iRoas.toFixed(3) : null,
      incrementalCac: iCac != null ? Math.round(iCac) : null });
  }
  return { title: r.design ? 'AAJ geo test design: a weighted control' : 'AAJ geo test readout: a weighted control', verdict, sections: S, json };
}

// The sections as lines of text. withJson false leaves the JSON block off, for a tool's "copy as text".
function geoReport(g, r, o, withJson) {
  const s = geoSections(g, r, o), rule = '─'.repeat(64), L = ['', s.title, rule];
  s.sections.forEach((sec, i) => {
    if (i) L.push('');
    if (sec.head) L.push(sec.head);
    (sec.lead || []).forEach(p => geoWrap('  ', p, 2).forEach(x => L.push(x)));
    (sec.rows || []).forEach(row => geoWrap('  ' + (row[0].length < sec.width ? row[0].padEnd(sec.width) : row[0] + '  '), row[1]).forEach(x => L.push(x)));
    if (sec.table) {
      const wide = k => sec.table.reduce((m, x) => Math.max(m, x[k].length), 0), ww = wide('week'), wo = wide('observed'), we = wide('expected'), wg = wide('gap');
      sec.table.forEach(x => L.push('  Week ' + x.week.padStart(ww) + '   observed ' + x.observed.padStart(wo) + '   expected ' + x.expected.padStart(we) + '   gap ' + x.gap.padStart(wg)));
    }
    (sec.paras || []).forEach(p => geoWrap('  ', p, 2).forEach(x => L.push(x)));
  });
  L.push('');
  if (withJson === false) return L;
  L.push(rule);
  L.push('JSON');
  JSON.stringify(s.json, null, 2).split('\n').forEach(x => L.push(x));
  L.push('');
  return L;
}
/* aaj:geo:end */

const pct = (n, d = 2) => (n * 100).toFixed(d) + "%";
// Days print in full with thousands separators, never in e-notation (a tiny --mde needs astronomically many).
const fmtDays = (d) => Math.round(d).toLocaleString('en-US');
const money = n => (n < 0 ? "-$" : "$") + Math.abs(Math.round(n)).toLocaleString("en-US");
const int = n => Math.round(n).toLocaleString("en-US");

function reportDesign(o, r) {
  const L = [];
  L.push("");
  L.push("AAJ incrementality test design");
  L.push("─".repeat(64));
  L.push(`  Baseline rate           ${pct(r.p1)}`);
  L.push(`  Detecting a lift of     ${o.mde}% relative  (${pct(r.p1)} → ${pct(r.p2)})`);
  for (const k of (o._assumed || [])) L.push(`  Note: ${k} was not given; the default of ${DEFAULTS[k]} is assumed. Pass --${k} to use your own.`);
  L.push(`  Confidence / power      ${(1 - num(o.alpha)) * 100}% / ${num(o.power) * 100}%`);
  L.push("");
  L.push("Required");
  L.push(`  Sample per group        ${int(r.nPerGroup)}`);
  L.push(`  Total sample            ${int(r.totalN)}`);
  L.push(`  Daily traffic           ${int(num(o.daily))}  (${o.split}% control / ${100 - num(o.split)}% treatment)`);
  L.push(`  Test duration           ${r.days === Infinity ? "never: no traffic in one group" : fmtDays(r.days) + " days"}`);
  L.push("");
  L.push("Cost of the holdout");
  L.push(`  Lift withheld           ~${int(r.withheld)} conversions (the extra ones the treatment would add)`);
  L.push(r.holdoutCost == null ? "  Value forgone           not shown: no value per conversion was given (pass --value)" : `  Value forgone          ~${money(r.holdoutCost)}`);
  L.push("");
  if (r.days > 42) {
    L.push(`  ${fmtDays(r.days)} days is long. Seasonality and competing changes will contaminate it.`);
    L.push("  Either accept a larger detectable lift, or run a geo test where whole");
    L.push("  markets are held out rather than a share of traffic.");
  } else if (r.days < 7) {
    L.push("  Under a week means you won't cover a full weekly cycle. Run at least 7 days");
    L.push("  regardless of what the sample size says: weekday and weekend behave differently.");
  } else {
    L.push("  Duration is workable. Hold everything else constant for the whole window.");
  }
  L.push("");
  L.push("─".repeat(64));
  L.push("JSON");
  L.push(JSON.stringify({
    mode: "design",
    baselineRate: +r.p1.toFixed(5), targetRate: +r.p2.toFixed(5),
    samplePerGroup: r.nPerGroup, totalSample: r.totalN,
    durationDays: r.days === Infinity ? null : r.days,
    holdoutValueForgone: r.holdoutCost == null ? null : Math.round(r.holdoutCost)
  }, null, 2));
  L.push("");
  return L.join("\n");
}

function reportReadout(o, r) {
  const sig = r.pValue < num(o.alpha);
  const L = [];
  L.push("");
  L.push("AAJ incrementality readout");
  L.push("─".repeat(64));
  if (r.underpowered) {
    L.push("  Inconclusive: the test was never large enough to detect this effect.");
  } else if (sig && r.incremental > 0) {
    L.push("  Incremental: the lift is real at the chosen confidence level.");
  } else if (sig && r.incremental < 0) {
    L.push("  Negative: the treatment performed worse, significantly.");
  } else {
    L.push("  Not significant: no detectable difference. The spend may be replacing");
    L.push("  conversions you would have got anyway.");
  }
  L.push("");
  L.push("Rates");
  L.push(`  Control                 ${pct(r.p1)}   (${int(num(o.controlConv))} / ${int(num(o.controlN))})`);
  L.push(`  Treatment               ${pct(r.p2)}   (${int(num(o.treatConv))} / ${int(num(o.treatN))})`);
  // With no control conversions a relative lift has no base: say so instead of printing Infinity.
  const rel = (v) => (Number.isFinite(v) ? `${(v * 100).toFixed(1)}%` : null);
  L.push(`  Relative lift           ${rel(r.lift) || "not defined: the control group had no conversions"}`);
  L.push("");
  L.push("Significance");
  L.push(`  p-value                 ${r.pValue < 0.0001 ? "<0.0001" : r.pValue.toFixed(4)}   ${sig ? "significant" : "not significant"}`);
  L.push(`  ${(1 - num(o.alpha)) * 100}% CI on difference  ${pct(r.ciLow)} to ${pct(r.ciHigh)}`);
  L.push(`  Smallest lift this test could detect: ${rel(r.detectableRel) || "not defined at a control rate of 0"}`);
  L.push("");
  L.push("Incrementality");
  L.push(`  Expected at control rate ${int(r.counterfactual)} conversions`);
  L.push(`  Actually observed        ${int(num(o.treatConv))}`);
  L.push(`  Incremental              ${int(r.incremental)}`);
  if (r.incrementalValue == null) {
    L.push("  Incremental value        not shown: no value per conversion was given (pass --value)");
  } else {
    L.push(`  Incremental value        ${money(r.incrementalValue)}`);
  }
  if (r.iRoas != null) L.push(`  iROAS                    ${r.iRoas.toFixed(2)}x   (spend ${money(num(o.spend))})`);
  if (o.spend != null && num(o.spend) > 0) {
    L.push(`  Incremental CAC          ${r.iCac != null && r.iCac > 0 ? money(r.iCac) : "n/a"}`);
  }
  L.push("");
  if (r.underpowered) {
    L.push(`  Read this carefully: this sample could only reliably detect a lift of`);
    L.push(`  ${(r.detectableRel * 100).toFixed(1)}% or more, but you said you'd care about ${(r.careAbout * 100).toFixed(0)}% (--mde).`);
    L.push(`  "Not significant" here means the test was too small, not that the`);
    L.push("  channel doesn't work. Rerun at the sample size the design mode gives you.");
  } else if (r.careAbout == null) {
    L.push("  No --mde was given, so no verdict is made on whether the test was big enough.");
    L.push(rel(r.detectableRel) ? `  It could reliably detect a lift of ${rel(r.detectableRel)} or more; pass --mde with the lift you would act on.`
      : "  With no control conversions, no relative lift can be sized; compare the absolute difference above instead.");
  } else if (!sig) {
    L.push(`  The test could detect a ${(r.detectableRel * 100).toFixed(1)}% lift and found nothing at that`);
    L.push("  level. That is a real result, not a failed test: treat this channel's");
    L.push("  attributed conversions as suspect until proven otherwise.");
  }
  L.push("");
  L.push("─".repeat(64));
  L.push("JSON");
  L.push(JSON.stringify({
    mode: "readout",
    controlRate: +r.p1.toFixed(5), treatmentRate: +r.p2.toFixed(5),
    relativeLift: +(r.lift * 100).toFixed(2),
    pValue: +r.pValue.toFixed(5), significant: sig, underpowered: r.underpowered,
    smallestDetectableLiftPct: +(r.detectableRel * 100).toFixed(2),
    incrementalConversions: Math.round(r.incremental),
    incrementalValue: r.incrementalValue == null ? null : Math.round(r.incrementalValue),
    iRoas: r.iRoas != null ? +r.iRoas.toFixed(3) : null,
    incrementalCac: r.iCac != null ? Math.round(r.iCac) : null
  }, null, 2));
  L.push("");
  return L.join("\n");
}

const HELP = `
AAJ incrementality: design a holdout or geo test, then read it honestly.

A holdout has two modes. Supply --treat-conv and it reads out; otherwise it
designs. A geo test takes one JSON object with "geo": see further down.

This engine designs and reads out holdout and geo tests. It does not build a
marketing mix model (MMM); that method is guidance in the skill only.
Unknown or misspelled options stop the run with an error. A single JSON
object with the same names (camelCase: controlN, treatConv) also works.

Design
  --baseline    2.5     Baseline conversion rate, %
  --mde         15      Minimum detectable effect, % relative lift
  --alpha       0.05    0.10 | 0.05 | 0.01
  --power       0.80    0.80 | 0.90 | 0.95
  --daily       4000    Total daily traffic to split
  --split       50      % held out as control
  --value       400     Value per conversion, $

Readout
  --control-n           Control group size
  --control-conv        Control conversions
  --treat-n             Treatment group size
  --treat-conv          Treatment conversions
  --spend               Channel spend over the window, $  (enables iROAS)
  --value       400     Value per conversion, $

Geo test with a weighted control (one JSON object; numbers as numbers)
  When the spend runs in some regions and not in others. No single region is
  a fair control, so the control is a weighted mix of the regions left out,
  fitted to track the test regions' weekly results before launch.
  {
    "geo": {
      "regions": [                       3 to 30, each with the same weeks
        { "name": "North", "weeks": [976, 961, 1044] }
      ],                                 results a week, oldest first, 0 or more
      "test": ["North"],                 the test regions; at least two others
      "preWeeks": 20,                    weeks before launch (8 to 260). Leave it
                                         out when every week is before launch.
      "testWeeks": 4                     before launch only: the planned length,
    },                                   1 to 52 (default 4)
    "mde": 15,                           optional: the lift you would act on, %
    "value": 400, "spend": 30000,        optional; spend needs weeks after launch
    "alpha": 0.05, "power": 0.80
  }
  Before launch it gives the weights, the dry runs and the smallest lift the
  test can detect. With weeks after launch it reads the lift against the
  weighted control. A test of n weeks needs 8 + 3n weeks before launch.
  --geo-demo runs Example Co.'s read-out (invented numbers).

Why this and not attribution
  Attribution tells you which touchpoint preceded a conversion. It cannot
  tell you whether the conversion would have happened anyway. Only a holdout
  answers that, and the answer is often uncomfortable, particularly for
  retargeting and branded search, where attributed volume is high and
  incremental volume frequently is not.

The most valuable output here is the underpowered warning. A test that finds
"no significant difference" when it could never have detected the effect is
not evidence of no effect, and it is routinely reported as though it were.
`;

const NAMES = {
  "--baseline": "baseline", "--mde": "mde", "--alpha": "alpha", "--power": "power",
  "--daily": "daily", "--split": "split", "--value": "value", "--spend": "spend",
  "--control-n": "controlN", "--control-conv": "controlConv",
  "--treat-n": "treatN", "--treat-conv": "treatConv"
};
const FIELD_NAMES = Object.values(NAMES);

function fail(msg) { console.error(msg + "\nRun --help for the options."); process.exit(1); }

function parseArgs(argv) {
  const o = { ...DEFAULTS };
  const given = new Set();
  const set = (k, v) => {
    const n = typeof v === "number" ? v : (typeof v === "string" && v.trim() !== "" ? Number(v) : NaN);
    if (!Number.isFinite(n)) fail(`"${k}" must be a number (got ${JSON.stringify(v)}).`);
    o[k] = n; given.add(k);
  };
  const first = argv.find(a => a.trim().startsWith("{"));
  if (first) {
    if (argv.length > 1) fail("Give either one JSON object or --flags, not both.");
    let j;
    try { j = JSON.parse(first); } catch (e) { fail("Invalid JSON: " + e.message); }
    if (!j || typeof j !== "object" || Array.isArray(j)) fail("The input must be a JSON object.");
    strictLimits(j, limitRules());
    if (Object.prototype.hasOwnProperty.call(j, "geo")) return { _geo: j };
    const bad = Object.keys(j).filter(k => !FIELD_NAMES.includes(k));
    if (bad.length) fail(`Unrecognised field${bad.length > 1 ? "s" : ""}: ${bad.map(k => '"' + k + '"').join(", ")}. Expected: ${FIELD_NAMES.join(", ")}.`);
    for (const k of Object.keys(j)) set(k, j[k]);
  } else {
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (a === "--json") continue;
      const k = NAMES[a];
      if (!k) fail(`Unrecognised argument "${a}".`);
      if (argv[i + 1] === undefined || (argv[i + 1].startsWith("--") && !/^-?\d/.test(argv[i + 1]))) fail(`${a} needs a value.`);
      set(k, argv[++i]); 
    }
  }
  o._given = given;
  return o;
}

// Example Co. (invented numbers): 20 weeks before launch and 4 after, the spend in North only.
const GEO_DEMO = {
  geo: {
    regions: [
      { name: "North", weeks: [976, 961, 1044, 1090, 849, 1078, 861, 756, 817, 769, 808, 711, 784, 827, 851, 870, 1005, 1072, 847, 832, 967, 986, 1008, 1152] },
      { name: "South", weeks: [385, 390, 403, 381, 386, 400, 400, 378, 365, 349, 370, 344, 369, 364, 406, 386, 409, 420, 367, 365, 392, 383, 362, 378] },
      { name: "East", weeks: [352, 364, 356, 372, 305, 380, 314, 301, 315, 304, 304, 294, 310, 307, 314, 321, 358, 355, 299, 333, 323, 288, 303, 316] },
      { name: "West", weeks: [506, 515, 554, 552, 423, 532, 436, 416, 442, 442, 428, 428, 437, 454, 466, 474, 473, 482, 436, 443, 462, 451, 430, 472] },
      { name: "Central", weeks: [1036, 1024, 1050, 1145, 789, 1075, 833, 756, 771, 759, 797, 727, 756, 789, 870, 826, 963, 1028, 793, 844, 833, 806, 821, 937] },
      { name: "Coastal", weeks: [318, 315, 348, 308, 289, 329, 291, 272, 282, 247, 255, 263, 260, 270, 268, 286, 307, 333, 288, 264, 289, 287, 282, 321] }
    ],
    test: ["North"], preWeeks: 20
  },
  mde: 15, value: 120, spend: 30000
};

// A geo test (1.1.0): one JSON object with "geo". Strict like the rest: numbers are numbers.
const GEO_TOP = ["geo", "alpha", "power", "mde", "value", "spend"];
function runGeo(j) {
  const bad = Object.keys(j).filter(k => !GEO_TOP.includes(k));
  if (bad.length) fail(`Unrecognised field${bad.length > 1 ? "s" : ""} beside "geo": ${bad.map(k => '"' + k + '"').join(", ")}. A geo test takes: ${GEO_TOP.join(", ")}.`);
  for (const k of GEO_TOP.slice(1)) if (j[k] !== undefined && (typeof j[k] !== "number" || !Number.isFinite(j[k]))) fail(`"${k}" must be a number (got ${JSON.stringify(j[k])}).`);
  const alpha = j.alpha === undefined ? DEFAULTS.alpha : j.alpha, power = j.power === undefined ? DEFAULTS.power : j.power;
  if (!Z_ALPHA[alpha]) fail(`"alpha" must be one of: ${Object.keys(Z_ALPHA).join(", ")}`);
  if (!Z_POWER[power]) fail(`"power" must be one of: ${Object.keys(Z_POWER).join(", ")}`);
  let g;
  try { g = geoCheck(j.geo, j); } catch (e) { fail(e.message); }
  console.log(geoReport(g, geoTest(g, alpha, power), { alpha, power, value: j.value, spend: j.spend }).join("\n"));
}

function main() {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) { console.log(HELP); return; }

  if (argv.length === 1 && argv[0] === "--geo-demo") { console.log("\n(geo demo: Example Co., invented numbers)"); return runGeo(GEO_DEMO); }
  const demo = argv.length === 0 || (argv.length === 1 && argv[0] === "--demo");
  const o = demo ? { ...DEFAULTS, _given: new Set() } : parseArgs(argv);
  if (o._geo) return runGeo(o._geo);
  const g = o._given;
  const has = k => g.has(k);
  const isReadout = ["controlN", "controlConv", "treatN", "treatConv"].some(has);

  if (!Z_ALPHA[num(o.alpha)]) fail(`--alpha must be one of: ${Object.keys(Z_ALPHA).join(", ")}`);
  if (!Z_POWER[num(o.power)]) fail(`--power must be one of: ${Object.keys(Z_POWER).join(", ")}`);
  if (num(o.value) < 0) fail("--value cannot be negative.");
  o._noValue = !demo && !has("value");

  if (isReadout) {
    const missing = ["controlN", "controlConv", "treatN", "treatConv"].filter(k => !has(k));
    if (missing.length) fail("Readout needs all of: --control-n --control-conv --treat-n --treat-conv");
    for (const k of ["baseline", "daily", "split"]) if (has(k)) fail(`--${k} is a design option and cannot be combined with a readout.`);
    for (const k of ["controlN", "controlConv", "treatN", "treatConv"]) if (!Number.isInteger(num(o[k])) || num(o[k]) < 0) fail(`--${k.replace(/[A-Z]/g, c => "-" + c.toLowerCase())} must be a whole number.`);
    if (num(o.controlConv) > num(o.controlN) || num(o.treatConv) > num(o.treatN)) fail("Conversions cannot exceed group size.");
    if (num(o.controlN) <= 0 || num(o.treatN) <= 0) fail("Group sizes must be greater than zero.");
    if (!has("mde")) o.mde = null;
    if (has("spend") && num(o.spend) < 0) fail("--spend cannot be negative.");
    const r = readout(o);
    if (argv.includes("--json")) {
      const sig = r.pValue < num(o.alpha);
      console.log(JSON.stringify({ mode: "readout", relativeLift: +(r.lift * 100).toFixed(2), pValue: +r.pValue.toFixed(5), significant: sig, underpowered: r.underpowered, smallestDetectableLiftPct: +(r.detectableRel * 100).toFixed(2), incrementalConversions: Math.round(r.incremental), incrementalValue: r.incrementalValue == null ? null : Math.round(r.incrementalValue), iRoas: r.iRoas != null ? +r.iRoas.toFixed(3) : null }, null, 2));
      return;
    }
    console.log(reportReadout(o, r));
    return;
  }

  if (has("spend")) fail("--spend is a readout option; give the four group counts as well.");
  if (num(o.baseline) <= 0 || num(o.baseline) >= 100) fail("--baseline is a percentage between 0 and 100.");
  if (num(o.mde) <= 0) fail("--mde must be greater than zero.");
  if (num(o.split) <= 0 || num(o.split) >= 100) fail("--split is a percentage between 0 and 100.");
  if (num(o.daily) <= 0) fail("--daily must be greater than zero.");
  if (num(o.baseline) * (1 + num(o.mde) / 100) >= 100) fail("baseline x (1 + mde) must stay under 100%.");
  o._assumed = demo ? [] : ["mde", "alpha", "power", "daily", "split", "baseline"].filter(k => !has(k) && k !== "alpha" && k !== "power");

  const r = design(o);
  if (argv.includes("--json")) {
    console.log(JSON.stringify({ mode: "design", samplePerGroup: r.nPerGroup, totalSample: r.totalN, durationDays: r.days === Infinity ? null : r.days, holdoutValueForgone: r.holdoutCost == null ? null : Math.round(r.holdoutCost) }, null, 2));
    return;
  }
  if (demo) console.log("\n(demo with built-in numbers: pass options or --help)");
  console.log(reportDesign(o, r));
}

// Number limits (AAJ engine audit, Dec 11, 2026). No number in the input may be larger than
// 1,000,000,000,000, or smaller than minus that: past it the arithmetic is not readable. A count
// named in limitRules().whole must be a whole number, and a field in limitRules().caps has its own
// limit. Anything else is refused by name. "list[]" is each item of a list; "*" is each key.
function limitRules() {
  return { whole: ['controlN', 'controlConv', 'treatN', 'treatConv'] };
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
module.exports = { design, readout, normalCdf, Z_ALPHA, Z_POWER, geoCheck, geoTest, geoReport, geoSections, geoVerdict, geoWeights, geoFit, geoDryRuns, tTail, tQuantile };
