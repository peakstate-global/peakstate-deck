/* ?motion: the foreground of every presented slide settles by 7 seconds, and
   anything that loops for ever is marked data-ambient on purpose. */
import { test, expect } from '@playwright/test';

test('the motion audit reports when each slide settles and flags late or unmarked motion', async ({ page }) => {
  await page.goto('/deck-motion.html?motion');
  const report = await page.locator('pre#motion-report').textContent({ timeout: 15000 });
  const line = (label) => report.split('\n').find((l) => l.includes(`${label}]`)) || '';

  expect(line('Still')).toMatch(/still/);
  expect(line('Quick')).toMatch(/settles 1\.5s/);
  expect(line('Slow')).toMatch(/LATE settles 8\.0s/);
  expect(line('Loop')).toMatch(/LOOP/);
  expect(line('Loop')).not.toMatch(/still/);
  expect(line('Ambient')).toMatch(/settles 1\.5s/);
  expect(line('Ambient')).toMatch(/1 ambient/);
  expect(line('Ambient')).not.toMatch(/LOOP/);
  expect(report).not.toContain('Hidden]');
  expect(report).toContain('2 PROBLEM(S)');
});

test('?motion steps every click build and flags late or unmarked motion a click starts', async ({ page }) => {
  await page.goto('/deck-motion-builds.html?motion');
  const report = await page.locator('pre#motion-report').textContent({ timeout: 15000 });
  const click = (label, n) => report.split('\n').find((l) => l.includes(`${label}, click ${n}]`)) || '';

  expect(report.split('\n').find((l) => l.includes('Click ok]'))).toMatch(/still/);   // the arrival line is kept
  expect(click('Click ok', 1)).toMatch(/settles 0\.5s/);
  expect(click('Click ok', 2)).toMatch(/settles 0\.5s/);
  expect(click('Click ok', 2)).not.toMatch(/LATE|LOOP/);
  expect(click('Click late', 1)).toMatch(/LATE settles 8\.0s/);
  expect(click('Click loop', 1)).toMatch(/LOOP x1/);
  expect(click('Click ambient', 1)).toMatch(/1 ambient/);
  expect(click('Click ambient', 1)).not.toMatch(/LOOP/);
  // A loop that runs while its build is hidden belongs to the click that shows it.
  expect(report.split('\n').find((l) => l.includes('Click bob]'))).not.toMatch(/ambient/);
  expect(click('Click bob', 1)).not.toMatch(/ambient/);
  expect(click('Click bob', 2)).toMatch(/1 ambient/);
  expect(report).not.toContain('Click skipped');   // data-deck-skip: presenting never reaches it
  expect(report).toContain('2 PROBLEM(S)');
});
