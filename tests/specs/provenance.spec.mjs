/* The references page with the provenance block: two reference columns fill the
   width, and the block sits small under the right-hand list, inside the slide. */
import { test, expect } from '@playwright/test';
import { shot } from './helpers.mjs';

test('references fill both columns and the provenance block sits small under the list', async ({ page }) => {
  await page.goto('/deck-refs-prov.html');
  await page.waitForFunction(() => customElements.get('deck-stage'));
  await page.evaluate(() => document.fonts.ready);
  const m = await page.evaluate(() => {
    const box = (e) => e.getBoundingClientRect();
    const lists = [...document.querySelectorAll('.refgrid > ol.apa, .refgrid > div > ol.apa')].map(box);
    const prov = document.querySelector('.prov');
    const sec = document.querySelector('section');
    return { l: lists[0], r: lists[1], p: box(prov), s: box(sec),
             pfs: parseFloat(getComputedStyle(prov).fontSize),
             lfs: parseFloat(getComputedStyle(document.querySelector('.apa li')).fontSize),
             over: sec.scrollHeight - sec.clientHeight,
             first: [...document.querySelectorAll('.apa')[1].querySelectorAll('li')][0].textContent.length > 0,
             att: document.querySelector('.prov dd').textContent,
             links: [...document.querySelectorAll('.prov a')].map(a => a.getAttribute('href')),
             labels: [...document.querySelectorAll('.prov dt')].map(e => e.textContent) };
  });
  const k = m.s.width / 1920;   // the stage scales the 1920px canvas to the viewport
  expect(m.l.width / k, 'left column is half the grid').toBeGreaterThan(700);
  expect(m.r.width / k, 'right column is half the grid').toBeGreaterThan(700);
  expect(m.p.top, 'the block is under the right-hand list').toBeGreaterThanOrEqual(m.r.bottom - 1);
  expect(Math.abs(m.p.left - m.r.left), 'and starts at its left edge').toBeLessThan(2);
  expect(m.pfs, 'the block is smaller than the entries').toBeLessThan(m.lfs);
  expect(m.over, 'nothing clips').toBeLessThanOrEqual(2);
  expect(m.att.startsWith('Concepts, arc, and stories written by A. Writer.')).toBe(true);
  expect(m.links, 'the skill link and the relative sidecar link are real anchors').toEqual(['https://example.com/skill', 'deck.html.sourced']);
  expect(m.labels, 'no References row on the references slide').toEqual(['Attribution', 'Accountable', 'Limitations']);
  await shot(page, 'references-provenance');
});
