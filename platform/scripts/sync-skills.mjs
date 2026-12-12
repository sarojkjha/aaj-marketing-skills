#!/usr/bin/env node
// =====================================================================
// AAJ Marketing Skills — catalog sync (Step 4)
// Reads every skills/<slug>/SKILL.md — frontmatter AND body — and upserts it
// into the Supabase catalog, so the repo stays the single source of truth.
// The body is stored in skills.body_md so skill pages can server-render the
// full text: without it every skill page is a metadata stub with nothing for
// search engines or AI answer engines to cite.
//
// SETUP (run from the repo root):
//   npm init -y
//   npm install @supabase/supabase-js gray-matter
//   export SUPABASE_URL="https://<project>.supabase.co"
//   export SUPABASE_SERVICE_ROLE_KEY="<service-role-key>"   # server-side only — never ship to the browser
//   node platform/scripts/sync-skills.mjs
//
// LOVABLE CLOUD (no service role key available): deploy the catalog-sync edge
// function (platform/supabase/functions/catalog-sync) in the skills project, set
// its CATALOG_SYNC_TOKEN secret, then instead of the two variables above:
//   CATALOG_SYNC_URL="https://<project>.supabase.co/functions/v1/catalog-sync"
//   CATALOG_SYNC_TOKEN="<the same token>"
// The rows are built here exactly as below and the function does the writes.
//
// Run schema.sql and seed-categories.sql first. Re-run this any time skills change
// (e.g. in CI on push to main).
// =====================================================================

import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import matter from 'gray-matter';

// Runs an engine's --demo and captures the output, so the worked-example email
// can show a real run rather than a description of one. Deterministic: demos use
// fixed sample data. Failure is non-fatal — the skill still syncs without it.
// Per-skill demo arguments. Default is --demo. Override where the default run
// is a poor showcase: agent-readiness-audit's --demo scores 0/100 with nothing
// passing, and --all scores 100/100 with no gaps at all. Neither demonstrates
// what the engine is for. This profile scores 59/100 and surfaces real gaps.
const DEMO_ARGS = {
  'agent-readiness-audit': [
    '--ssr', '--schema', '--clean-headings',
    '--self-serve', '--no-captcha',
    '--org-schema', '--consistent-facts',
    '--allows-ai-crawlers', '--no-agent-blocking'
  ]
};

function captureDemo(resDir, slug) {
  const engine = readdirSync(resDir).find(f => f.endsWith('.js') || f.endsWith('.mjs'));
  if (!engine) return null;
  const args = DEMO_ARGS[slug] || ['--demo'];
  try {
    const out = execFileSync(process.execPath, [join(resDir, engine), ...args], {
      encoding: 'utf8',
      timeout: 20000,
      maxBuffer: 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    return (out || '').trim() || null;
  } catch (e) {
    console.warn(`  ! demo capture failed for ${resDir}: ${e.message.split('\n')[0]}`);
    return null;
  }
}

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SKILLS_DIR = join(REPO_ROOT, 'skills');

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
const syncUrl = process.env.CATALOG_SYNC_URL;
const syncToken = process.env.CATALOG_SYNC_TOKEN;
const VIA_FUNCTION = !!(syncUrl && syncToken);
if (!VIA_FUNCTION && (!url || !key)) {
  console.error('Set CATALOG_SYNC_URL and CATALOG_SYNC_TOKEN (Lovable Cloud), or SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.');
  process.exit(1);
}
if (VIA_FUNCTION && !/^https:\/\/[a-z0-9]+\.supabase\.co\/functions\/v1\/catalog-sync$/.test(syncUrl)) {
  console.error('CATALOG_SYNC_URL should look like https://<project>.supabase.co/functions/v1/catalog-sync');
  process.exit(1);
}
const db = VIA_FUNCTION ? null : createClient(url, key, { auth: { persistSession: false } });
const BATCH = 5;

async function postBatch(batch) {
  const res = await fetch(syncUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-sync-token': syncToken },
    body: JSON.stringify({ skills: batch.map((b) => b.payload) })
  });
  const text = await res.text();
  let out; try { out = JSON.parse(text); } catch { out = null; }
  if (!res.ok && !(out && out.results)) throw new Error(`catalog-sync returned ${res.status}: ${text.slice(0, 300)}`);
  let ok = 0;
  for (const r of out.results) {
    const b = batch.find((x) => x.payload.row.slug === r.slug);
    for (const w of r.warnings || []) console.warn(`  ! ${r.slug}: ${w}`);
    if (!r.ok) { console.error(`  \u2717 ${r.slug}:`, r.error); continue; }
    ok++;
    console.log(`  \u2713 ${b ? b.label : r.slug}`);
  }
  return ok;
}

// kind must stay within the values the schema allows: tool | playbook | guide | other.
// The LABEL is what the page shows, so templates, articles and reports get their
// own wording without a schema change.
const linkKind = (u) =>
  u.includes('/tools/') ? 'tool'
  : u.includes('/playbooks/') ? 'playbook'
  : u.includes('/guide') ? 'guide'
  : 'other';

const linkLabel = (u) =>
  u.includes('/tools/') ? 'Interactive tool'
  : u.includes('/playbooks/') ? 'Playbook'
  : u.includes('/resources/') ? 'Template'
  : u.includes('/blog/') ? 'Article'
  : (u.includes('/benchmarks') || u.includes('/reports/')) ? 'Report'
  : u.includes('/guide') ? 'Guide'
  : 'Resource';

async function main() {
  // category name -> id (the edge function resolves names itself)
  let catByName = {};
  if (!VIA_FUNCTION) {
    const { data: cats, error: cErr } = await db.from('categories').select('id,name');
    if (cErr) throw cErr;
    catByName = Object.fromEntries((cats || []).map(c => [c.name, c.id]));
  }
  const pending = [];

  const slugs = readdirSync(SKILLS_DIR).filter(d => existsSync(join(SKILLS_DIR, d, 'SKILL.md')));
  const published = new Set(); // row slugs (frontmatter `name`) this run publishes
  let ok = 0;

  // Engine specs, built by platform/scripts/generate-engine-specs.mjs. Synced as
  // skills.spec so each skill page can show them; a database without the column
  // syncs without it (see the retry below).
  const specsPath = join(SKILLS_DIR, '..', 'docs', 'engines', 'specs.json');
  const specBySlug = existsSync(specsPath)
    ? Object.fromEntries(JSON.parse(readFileSync(specsPath, 'utf8')).engines.map((e) => [e.slug, e]))
    : {};

  for (const slug of slugs) {
    const dir = join(SKILLS_DIR, slug);
    const { data, content } = matter(readFileSync(join(dir, 'SKILL.md'), 'utf8'));
    const m = data.metadata || {};
    const resDir = join(dir, 'resources');
    const hasEngine = existsSync(resDir) && readdirSync(resDir).some(f => f.endsWith('.js') || f.endsWith('.mjs') || f.endsWith('.py'));

    published.add(data.name);
    const row = {
      slug: data.name,
      // Display name: the body's H1 is the human title the author already wrote
      // ("A/B Test Design & Significance"), so prefer it over the slug, which
      // renders as "Ab Test Significance".
      name: data.title || (/^#\s+(.+)$/m.exec(content || '')?.[1] || '').trim() || data.name,
      summary: (data.description || '').trim(),
      // Written for search results; the skill page uses it as its meta description.
      // A database without the column syncs without it (see the retry below).
      search_description: m.search_description ? String(m.search_description).trim() : null,
      category_id: catByName[m.category] || null,
      phase: m.phase || null,
      difficulty: m.difficulty || null,
      version: m.version ? String(m.version) : null,
      agents: m.agents || [],
      inputs: m.inputs || null,
      outputs: m.outputs || null,
      tags: m.tags || [],
      has_engine: hasEngine,
      repo_path: `skills/${slug}`,
      install_cmd: `npx skills add sarojkjha/aaj-marketing-skills --skill ${data.name}`,
      body_md: (content || '').trim() || null,
      demo_output: hasEngine ? captureDemo(resDir, slug) : null,
      spec: specBySlug[data.name] || null,
      published: true
    };

    // Topic assignment. Only sent when the frontmatter declares it, so the
    // skills whose topics were backfilled in the database are left untouched.
    // Declaring `topic:` in SKILL.md makes the repo the source of truth for the
    // taxonomy too, which is what a new skill needs to appear under its filter.
    if (m.topic) row.topic_slug = m.topic;
    if (Array.isArray(m.secondary_topics)) row.secondary_topics = m.secondary_topics;

    // Sprint membership, same rule: sent only when the frontmatter declares it.
    // A skill with no `sprint:` renders no sprint line rather than falling back
    // to a default one — an offer the skill does not belong to is worse than none.
    if (m.sprint) row.sprint_slug = m.sprint;
    if (VIA_FUNCTION) {
      delete row.category_id;
      const words = (row.body_md || '').split(/\s+/).filter(Boolean).length;
      if (!words) console.warn(`  ! ${slug}: empty body, so the page will render as a stub`);
      const demoNote = row.demo_output ? `, demo ${row.demo_output.length}c` : (hasEngine ? ', DEMO MISSING' : '');
      pending.push({
        label: `${data.name}  (${words} words${demoNote})`,
        payload: {
          row,
          category: m.category || '',
          links: (m.related_aaj || []).filter(Boolean).map((u, i) => ({ url: u, kind: linkKind(u), label: linkLabel(u), sort_order: i })),
          ...(Array.isArray(m.related) ? { related: m.related } : {})
        }
      });
      continue;
    }
    if (!catByName[m.category]) console.warn(`  ! ${slug}: category "${m.category}" not found; run seed-categories.sql`);

    // Upsert, tolerating a column this database has not been given yet. When a
    // column is missing (for example secondary_topics, added to the schema after
    // the first taxonomy pass), drop that field and retry rather than failing the
    // whole skill — and say so, so the gap gets fixed rather than hidden.
    let up, uErr;
    for (let attempt = 0; attempt < 3; attempt++) {
      ({ data: up, error: uErr } = await db.from('skills').upsert(row, { onConflict: 'slug' }).select('id').single());
      if (!uErr) break;
      const missing = /Could not find the '([^']+)' column/.exec(uErr.message || '');
      if (!missing || !(missing[1] in row)) break;
      console.warn(`  ! ${slug}: no '${missing[1]}' column in this database, so syncing without it. Add the column, then re-run.`);
      delete row[missing[1]];
    }
    if (uErr) { console.error(`  ✗ ${slug}:`, uErr.message); continue; }
    const skillId = up.id;

    // resource_links: replace from related_aaj
    await db.from('resource_links').delete().eq('skill_id', skillId);
    const links = (m.related_aaj || []).filter(Boolean).map((u, i) => ({
      skill_id: skillId, url: u, kind: linkKind(u), label: linkLabel(u), sort_order: i
    }));
    if (links.length) await db.from('resource_links').insert(links);

    // related_skills: optional frontmatter `metadata.related: [slug, ...]`
    if (Array.isArray(m.related)) {
      await db.from('related_skills').delete().eq('skill_id', skillId);
      await db.from('related_skills').insert(m.related.map(rs => ({ skill_id: skillId, related_slug: rs })));
    }

    ok++;
    const words = (row.body_md || '').split(/\s+/).filter(Boolean).length;
    if (!words) console.warn(`  ! ${slug}: empty body, so the page will render as a stub`);
    const demoNote = row.demo_output ? `, demo ${row.demo_output.length}c` : (hasEngine ? ', DEMO MISSING' : '');
    console.log(`  ✓ ${data.name}  (${words} words${demoNote})`);
  }
  for (let i = 0; i < pending.length; i += BATCH) ok += await postBatch(pending.slice(i, i + BATCH));
  console.log(`\nSynced ${ok}/${slugs.length} skills${VIA_FUNCTION ? ' via catalog-sync' : ''}.`);

  // --prune: a skill that was renamed or removed in the repo is unpublished on the
  // site, so the catalog (and every count read from it) matches skills/ exactly.
  // Rows are never deleted: the old page can still redirect to its new name.
  if (process.argv.includes('--prune')) {
    if (VIA_FUNCTION) {
      console.warn('  ! --prune needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY; skipped.');
    } else if (ok === slugs.length) {
      const { data: live, error: lErr } = await db.from('skills').select('slug').eq('published', true);
      if (lErr) throw lErr;
      const stale = (live || []).map(r => r.slug).filter(s => !published.has(s));
      if (stale.length) {
        const { error: pErr } = await db.from('skills').update({ published: false }).in('slug', stale);
        if (pErr) throw pErr;
        console.log(`Unpublished ${stale.length} skill(s) no longer in skills/: ${stale.join(', ')}`);
      } else {
        console.log('Nothing to unpublish: the site lists exactly the skills in skills/.');
      }
    } else {
      console.warn('  ! Some skills failed to sync, so nothing was unpublished.');
    }
  }
  if (ok < slugs.length) process.exitCode = 1;
}

main().catch(e => { console.error(e); process.exit(1); });
