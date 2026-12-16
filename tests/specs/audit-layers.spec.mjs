/* ?audit and the layer audit: a deck built from cut-outs that failed
   check-layers, or changed after it ran, is never "all N slides clean".

   The browser cannot hash files under file://, so build.py inlines two maps,
   `expected` (art/layers-audit.json) and `current` (hashed at build time), and
   ?audit only compares them. Each test scaffolds a real deck with bin/deck init,
   copies in the T02 fixture art, writes the audit record here (so the spec
   needs no Pillow), builds it, and opens index.html from file:// as a presenter
   would. */
import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, writeFileSync, appendFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = fileURLToPath(new URL('../..', import.meta.url));
const ART = join(REPO, 'tests', 'fixtures', 'layers-deck', 'art');
const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');

/** A scaffolded deck holding the named fixture slides; returns its folder. */
function deck(ids, { illustrated = false } = {}) {
  const dir = join(mkdtempSync(join(tmpdir(), 'deck-audit-')), 'd');
  execFileSync('python3', [join(REPO, 'bin', 'deck'), 'init', dir, '--theme', 'none',
    ...(illustrated ? ['--illustrated'] : [])], { stdio: 'pipe' });
  for (const id of ids) cpSync(join(ART, id), join(dir, 'art', id), { recursive: true });
  return dir;
}

/** The record check-layers would write, in its format (handoff 02). */
function audit(dir, ids, failing = []) {
  const slides = {};
  for (const id of ids) {
    const m = JSON.parse(readFileSync(join(dir, 'art', id, 'cutouts.json'), 'utf8'));
    const names = ['cutouts.json', m.plate.file, m.clean.file, ...m.cutouts.map((c) => c.file)];
    const files = Object.fromEntries(names.map((n) => [`art/${id}/${n}`, sha(join(dir, 'art', id, n))]));
    const bad = failing.includes(id);
    slides[id] = { ok: !bad, files, reasons: bad ? [{ cutout: 'sign', check: 'island',
      reason: 'a cluster of 12 px is under 0.5% of the largest', box: [10, 10, 20, 20] }] : [] };
  }
  writeFileSync(join(dir, 'art', 'layers-audit.json'),
    JSON.stringify({ version: 1, ok: !failing.length, art_bytes: 0, art_over_warn: false, slides }));
}

async function report(page, dir) {
  execFileSync('python3', ['build.py'], { cwd: dir, stdio: 'pipe' });
  await page.goto(pathToFileURL(join(dir, 'index.html')).href + '?audit');
  return page.locator('pre').textContent();
}

test('a clean check-layers record builds a clean audit', async ({ page }) => {
  const dir = deck(['01-clean']);
  audit(dir, ['01-clean']);
  const out = await report(page, dir);
  expect(out).not.toContain('LAYER');
  expect(out).toContain('all 1 slides clean');
});

test('a cut-out edited after the check is LAYER STALE, and counts as a problem', async ({ page }) => {
  const dir = deck(['01-clean']);
  audit(dir, ['01-clean']);
  appendFileSync(join(dir, 'art', '01-clean', 'sign.png'), Buffer.from([0]));
  const out = await report(page, dir);
  expect(out).toMatch(/LAYER STALE 01-clean: art\/01-clean\/sign\.png changed since check-layers ran/);
  expect(out).toContain('1 PROBLEM(S)');
});

test('cut-outs with no check-layers record are LAYER STALE', async ({ page }) => {
  const dir = deck(['01-clean']);
  const out = await report(page, dir);
  expect(out).toMatch(/LAYER STALE 01-clean: no check-layers record/);
  expect(out).toContain('1 PROBLEM(S)');
});

test('a slide whose cutouts.json is deleted after the check is LAYER STALE', async ({ page }) => {
  const dir = deck(['01-clean']);
  audit(dir, ['01-clean']);
  rmSync(join(dir, 'art', '01-clean', 'cutouts.json'));
  const out = await report(page, dir);
  expect(out).toMatch(/LAYER STALE 01-clean: art\/01-clean\/cutouts\.json/);
  expect(out).toContain('1 PROBLEM(S)');
});

test('a slide in the record and a slide not in it are both checked', async ({ page }) => {
  const dir = deck(['01-clean', '04-moved']);
  audit(dir, ['01-clean']);
  rmSync(join(dir, 'art', '01-clean', 'cutouts.json'));
  const out = await report(page, dir);
  expect(out).toMatch(/LAYER STALE 01-clean: art\/01-clean\/cutouts\.json/);
  expect(out).toMatch(/LAYER STALE 04-moved: no check-layers record/);
  expect(out).toContain('2 PROBLEM(S)');
});

test('a failing record is LAYER FAIL with its reason, and counts as a problem', async ({ page }) => {
  const dir = deck(['01-clean', '02-fleck']);
  audit(dir, ['01-clean', '02-fleck'], ['02-fleck']);
  const out = await report(page, dir);
  expect(out).toMatch(/LAYER FAIL 02-fleck: island \[sign\] a cluster of 12 px/);
  expect(out).not.toMatch(/LAYER \w+ 01-clean/);
  expect(out).toContain('1 PROBLEM(S)');
});

test('a drawn deck with no cut-outs builds exactly as before', async ({ page }) => {
  const dir = deck([]);
  const out = await report(page, dir);
  expect(readFileSync(join(dir, 'index.html'), 'utf8')).not.toContain('deck-audit');
  expect(out).not.toMatch(/LAYER|PROVENANCE/);
  expect(out).toContain('all 1 slides clean');
});

test('an illustrated deck with no author.json prints PROVENANCE, and not with one', async ({ page }) => {
  const dir = deck([], { illustrated: true });
  let out = await report(page, dir);
  expect(out).toMatch(/PROVENANCE/);
  expect(out).toContain('1 PROBLEM(S)');

  mkdirSync(join(dir, 'Working'), { recursive: true });
  writeFileSync(join(dir, 'Working', 'author.json'), JSON.stringify({ author: 'A Test Author' }));
  out = await report(page, dir);
  expect(out).not.toMatch(/PROVENANCE/);
  expect(out).toContain('all 1 slides clean');
});
