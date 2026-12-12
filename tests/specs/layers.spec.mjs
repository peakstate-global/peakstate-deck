/* Layer stacks: idle drift on the slide on screen, and a settled frame
   (every layer exactly on the stack box, no transform) wherever motion stops. */
import { test, expect } from '@playwright/test';

const DECK = '/deck-layers.html';

// Per layer on one slide: the animations it runs and its settled geometry.
const layersOn = (id) => {
  const stack = document.querySelector(`section[data-slide-id="${id}"] .deck-layers`);
  const s = stack.getBoundingClientRect();
  return [...stack.querySelectorAll('.deck-layer')].map((el) => {
    const r = el.getBoundingClientRect();
    return {
      depth: el.style.getPropertyValue('--depth'),
      anims: el.getAnimations().map((a) => a.animationName),
      transform: getComputedStyle(el).transform,
      onStack: [r.left - s.left, r.top - s.top, r.width - s.width, r.height - s.height]
        .every((d) => Math.abs(d) < 0.5),
    };
  });
};

async function expectSettled(page) {
  for (const id of ['one', 'two', 'three']) {
    for (const l of await page.evaluate(`(${layersOn})('${id}')`)) {
      expect(l.anims, `slide ${id} depth ${l.depth}`).toEqual([]);
      expect(l.transform, `slide ${id} depth ${l.depth}`).toBe('none');
      expect(l.onStack, `slide ${id} depth ${l.depth}`).toBe(true);
    }
    // The character: no loop, no transform, the blink overlay hidden.
    const fig = await page.evaluate((id) => {
      const f = document.querySelector(`section[data-slide-id="${id}"] .deck-figure`);
      if (!f) return null;
      const b = f.querySelector('.deck-blink');
      return { anims: [...f.getAnimations(), ...b.getAnimations()].length,
        transform: getComputedStyle(f).transform, rotate: getComputedStyle(f).rotate,
        scale: getComputedStyle(f).scale, blink: getComputedStyle(b).opacity };
    }, id);
    if (fig) expect(fig, `slide ${id} figure`).toEqual({ anims: 0, transform: 'none', rotate: 'none', scale: 'none', blink: '0' });
  }
}

test('on the active slide every moving layer drifts; on an inactive slide none does', async ({ page }) => {
  await page.goto(DECK);
  await page.waitForFunction(() => customElements.get('deck-stage'));
  const one = await page.evaluate(`(${layersOn})('one')`);
  expect(one.map((l) => l.anims)).toEqual([[], ['deck-drift'], ['deck-drift'], ['deck-drift']]);
  const two = await page.evaluate(`(${layersOn})('two')`);
  expect(two.every((l) => l.anims.length === 0)).toBe(true);
  // Every loop on the live slide, by name: nothing else runs there.
  const names = await page.evaluate(() => {
    const one = document.querySelector('section[data-slide-id="one"]');
    return document.getAnimations().filter((a) => one.contains(a.effect.target))
      .map((a) => a.animationName).sort();
  });
  expect(names).toEqual(['deck-blink', 'deck-breathe', 'deck-drift', 'deck-drift', 'deck-drift', 'deck-sway']);
});

test('at every drift extreme each moving layer still covers its stack, even a narrow one', async ({ page }) => {
  await page.goto(DECK);
  await page.waitForFunction(() => customElements.get('deck-stage'));
  // Pause each drift (every slide, inline, so inactive slides count too) at its four
  // keyframes, the x and y extremes, and sample the layer box against the stack box.
  const gaps = await page.evaluate(() => {
    const out = [];
    for (const stack of document.querySelectorAll('.deck-layers')) {
      const s = stack.getBoundingClientRect();
      for (const el of stack.querySelectorAll('.deck-layer:not(:first-child)')) {
        el.style.animation = 'deck-drift 24s linear 0s infinite paused';
        const [a] = el.getAnimations();
        for (const f of [0, 0.25, 0.5, 0.75]) {
          a.currentTime = 24000 * f;
          const r = el.getBoundingClientRect();
          out.push({ at: f, w: Math.round(s.width), depth: el.style.getPropertyValue('--depth'),
            moved: getComputedStyle(el).transform !== 'none',
            gap: Math.max(r.left - s.left, s.right - r.right, r.top - s.top, s.bottom - r.bottom) });
        }
      }
    }
    return out;
  });
  expect(gaps.length).toBeGreaterThan(0);
  for (const g of gaps) {
    expect(g.moved, JSON.stringify(g)).toBe(true);
    expect(g.gap, JSON.stringify(g)).toBeLessThanOrEqual(0);
  }
});

test('reduced motion shows the settled frame', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(DECK);
  await page.waitForFunction(() => customElements.get('deck-stage'));
  await expectSettled(page);
});

test('print shows the settled frame', async ({ page }) => {
  await page.goto(DECK);
  await page.waitForFunction(() => customElements.get('deck-stage'));
  await page.emulateMedia({ media: 'print' });
  await expectSettled(page);
});

test('?export shows the settled frame', async ({ page }) => {
  await page.goto(`${DECK}?export`);
  await page.waitForSelector('script#layout', { state: 'attached' });
  await expectSettled(page);
});

test('?audit reports the real overflow beside a stack and nothing for the stacks', async ({ page }) => {
  await page.goto(`${DECK}?audit`);
  const report = await page.locator('pre').textContent();
  const line = (label) => report.split('\n').find((l) => l.includes(`${label}]`)) || '';
  expect(line('One')).toMatch(/^01 ok /);
  expect(line('Two')).toMatch(/^02 ok /);
  expect(line('Three')).toMatch(/OVERFLOW .*<- div\.too-wide/);
  expect(report).not.toMatch(/squashed|deck-layer/);
  expect(report).toContain('1 PROBLEM(S)');
});

test('?motion counts the drift and the character loops as ambient, and every slide settles', async ({ page }) => {
  await page.goto(`${DECK}?motion`);
  const report = await page.locator('pre#motion-report').textContent({ timeout: 15000 });
  const line = (label) => report.split('\n').find((l) => l.includes(`${label}]`)) || '';
  // One and Two: three drifting layers, the figure's breathe and sway, and the blink.
  expect(line('One')).toMatch(/ 6 ambient/);
  expect(line('Two')).toMatch(/ 6 ambient/);
  expect(line('Three')).toMatch(/ 2 ambient/);
  expect(report).not.toMatch(/LOOP|LATE/);
  expect(report).toContain('all presented slides settle by 7s');
});

test('?export dumps one layer-stack item per stack, base layers in order, no blink', async ({ page }) => {
  await page.goto(`${DECK}?export`);
  const out = JSON.parse(await page.locator('script#layout').textContent({ timeout: 15000 }));
  const stacks = out.flatMap((s) => s.items.filter((i) => i.type === 'layer-stack'));
  expect(stacks).toHaveLength(3);
  const base = (n) => Array.from({ length: n }, (_, i) => `layers/scene-layer-${i + 1}.png`);
  expect(stacks[0].layers).toEqual(base(4));
  expect(stacks[1].layers).toEqual(base(4));
  expect(stacks[2].layers).toEqual(['layers/scene-layer-1.png', 'layers/scene-layer-4.png', 'layers/scene-layer-1.png']);
  expect(JSON.stringify(out)).not.toContain('scene-blink');
});
