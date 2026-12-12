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

test('the figure runs breathe and sway as two loops and the blink runs its own, on the slide on screen only', async ({ page }) => {
  await open(page);
  expect(await page.evaluate(`(${loopsOn})('one')`)).toEqual({
    figure: ['deck-breathe', 'deck-sway'], blink: [['deck-blink', 5300]],
  });
  expect(await page.evaluate(`(${loopsOn})('two')`)).toEqual({ figure: [], blink: [] });
  await page.evaluate(() => document.querySelector('deck-stage').goTo(1));
  // Slide Two sets --deck-blink-period: 5.9s on its figure.
  await expect.poll(() => page.evaluate(`(${loopsOn})('two')`)).toEqual({
    figure: ['deck-breathe', 'deck-sway'], blink: [['deck-blink', 5900]],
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
    // Breathe owns `scale` (4.5s), sway owns `rotate` (7s). [sway fraction, breathe fraction]:
    // each sway extreme alone, the breathe peak alone, and each sway extreme at a breathe peak.
    fig.style.animation = 'deck-breathe 4500ms linear infinite paused, deck-sway 7000ms linear infinite paused';
    const [breathe, sway] = fig.getAnimations();
    for (const [s, b] of [[0, 0], [0.5, 0], [0.25, 0.5], [0, 0.5], [0.5, 0.5]]) {
      sway.currentTime = 7000 * s;
      breathe.currentTime = 4500 * b;
      const cs = getComputedStyle(fig);
      // Where the figure's own rotate then scale put the rest offset: the overlay must be there.
      const m = new DOMMatrix().rotate(parseFloat(cs.rotate) || 0).scale(parseFloat(cs.scale) || 1);
      const want = [m.a * rest[0] + m.c * rest[1], m.b * rest[0] + m.d * rest[1]];
      const got = vec();
      const fr = face.getBoundingClientRect(), br = blink.getBoundingClientRect();
      out.push({ s, b, rotate: cs.rotate, scale: cs.scale, moved: !m.isIdentity,
        off: Math.hypot(got[0] - want[0], got[1] - want[1]),
        inside: br.left >= fr.left && br.right <= fr.right && br.top >= fr.top && br.bottom <= fr.bottom });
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

test('an inline transform-origin on a figure overrides the bottom-centre default', async ({ page }) => {
  await open(page);
  const origins = await page.evaluate(() => {
    const [one, two] = ['one', 'two'].map((id) => document.querySelector(`section[data-slide-id="${id}"] .deck-figure`));
    two.style.transformOrigin = '48.2% 96%';
    const px = (f) => getComputedStyle(f).transformOrigin.split(' ').map(parseFloat);
    const box = (f) => [f.offsetWidth, f.offsetHeight];
    return { one: px(one), oneBox: box(one), two: px(two), twoBox: box(two) };
  });
  const near = (got, want) => got.forEach((v, i) => expect(v).toBeCloseTo(want[i], 1));
  near(origins.one, [origins.oneBox[0] * 0.5, origins.oneBox[1]]);
  near(origins.two, [origins.twoBox[0] * 0.482, origins.twoBox[1] * 0.96]);
});
