/* Layer stacks: the character layer breathes, sways and blinks on the slide on
   screen, and the blink overlay rides with the face at every pose. */
import { test, expect } from '@playwright/test';

const DECK = '/deck-layers.html';

async function open(page) {
  await page.goto(DECK);
  await page.waitForFunction(() => customElements.get('deck-stage'));
}

const loopsOn = (id) => {
  const fig = document.querySelector(`section[data-slide-id="${id}"] .deck-figure`);
  const blink = fig.querySelector('.deck-blink');
  return {
    figure: fig.getAnimations().map((a) => a.animationName),
    blink: blink.getAnimations().map((a) => [a.animationName, a.effect.getComputedTiming().duration]),
  };
};

test('the figure runs one combined loop and the blink runs its own, on the slide on screen only', async ({ page }) => {
  await open(page);
  expect(await page.evaluate(`(${loopsOn})('one')`)).toEqual({
    figure: ['deck-breathe-sway'], blink: [['deck-blink', 5300]],
  });
  expect(await page.evaluate(`(${loopsOn})('two')`)).toEqual({ figure: [], blink: [] });
  await page.evaluate(() => document.querySelector('deck-stage').goTo(1));
  // Slide Two sets --deck-blink-period: 5.9s on its figure.
  await expect.poll(() => page.evaluate(`(${loopsOn})('two')`)).toEqual({
    figure: ['deck-breathe-sway'], blink: [['deck-blink', 5900]],
  });
});

test('at the sway extremes and the breathe peak the blink stays on the face', async ({ page }) => {
  await open(page);
  const poses = await page.evaluate(() => {
    const fig = document.querySelector('section[data-slide-id="one"] .deck-figure');
    const [face, blink] = fig.querySelectorAll('img');
    const centre = (el) => { const r = el.getBoundingClientRect(); return [(r.left + r.right) / 2, (r.top + r.bottom) / 2]; };
    const vec = () => { const f = centre(face), b = centre(blink); return [b[0] - f[0], b[1] - f[1]]; };
    fig.style.animation = 'none';
    const rest = vec();
    const out = [];
    // [animation, period ms, the fractions of it that are a sway extreme or a breathe peak]
    for (const [name, ms, at] of [['deck-breathe-sway', 9000, [0.25, 0.75]],
                                  ['deck-sway', 7000, [0, 0.5]],
                                  ['deck-breathe', 4500, [0.5]]]) {
      fig.style.animation = `${name} ${ms}ms linear infinite paused`;
      const [a] = fig.getAnimations();
      for (const f of at) {
        a.currentTime = ms * f;
        // Where the face's own transform puts the rest offset: the overlay must be there.
        const m = new DOMMatrix(getComputedStyle(fig).transform);
        const want = [m.a * rest[0] + m.c * rest[1], m.b * rest[0] + m.d * rest[1]];
        const got = vec();
        const fr = face.getBoundingClientRect(), br = blink.getBoundingClientRect();
        out.push({ name, f, moved: !m.isIdentity, off: Math.hypot(got[0] - want[0], got[1] - want[1]),
          inside: br.left >= fr.left && br.right <= fr.right && br.top >= fr.top && br.bottom <= fr.bottom });
      }
    }
    return out;
  });
  for (const p of poses) {
    expect(p.moved, JSON.stringify(p)).toBe(true);
    expect(p.inside, JSON.stringify(p)).toBe(true);
    expect(p.off, JSON.stringify(p)).toBeLessThanOrEqual(1);
  }
});

test('the blink overlay shows for 100 to 140 ms in each period', async ({ page }) => {
  await open(page);
  const shown = await page.evaluate(() => {
    const blink = document.querySelector('section[data-slide-id="one"] .deck-blink');
    const [a] = blink.getAnimations();
    a.pause();
    const period = a.effect.getComputedTiming().duration;
    let ms = 0;
    for (let t = 0; t < period; t++) {
      a.currentTime = t;
      if (+getComputedStyle(blink).opacity > 0.5) ms++;
    }
    return ms;
  });
  expect(shown).toBeGreaterThanOrEqual(100);
  expect(shown).toBeLessThanOrEqual(140);
});
