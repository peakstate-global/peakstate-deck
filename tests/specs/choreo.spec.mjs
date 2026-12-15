/* transition="choreo": the old slide is held while its parts leave, the new one
   builds in families, the brand travels, a key lands the change, going back
   shows the slide settled, reduced motion is a short crossfade, and a morph
   pair keeps one owner. Ported from the masterclass deck's motion cases. */
import { test, expect } from '@playwright/test';

const URL = '/deck-choreo.html';
const live = (page) => page.evaluate(() => document.querySelector('section[data-deck-active]')?.dataset.slideId);

async function open(page) {
  await page.goto(URL);
  await page.waitForFunction(() => customElements.get('deck-stage'));
  await page.waitForTimeout(300);
}
async function to(page, id) {
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => live(page)).toBe(id);
}
/** Every choreography animation on a slide (or its parts), as plain data. */
function anims(page, id) {
  return page.evaluate((sid) => {
    const sec = document.querySelector(`section[data-slide-id="${sid}"]`);
    return document.getAnimations().filter((a) => a.effect && a.effect.target &&
      (a.effect.target === sec || sec.contains(a.effect.target))).map((a) => {
      const t = a.effect.getTiming(), el = a.effect.target;
      return { id: a.id, delay: t.delay, duration: t.duration, fill: t.fill, state: a.playState,
               target: el.id || el.tagName };
    });
  }, id);
}

test('the old slide stays on screen while it leaves, and is gone after', async ({ page }) => {
  await open(page);
  await page.keyboard.press('ArrowRight');
  const during = await page.evaluate(() => {
    const one = document.querySelector('section[data-slide-id="one"]');
    return { held: one.classList.contains('mx-out'), vis: getComputedStyle(one).visibility,
             exits: one.querySelector('h2').getAnimations().filter((a) => a.id === 'mx-exit').length };
  });
  expect(during).toEqual({ held: true, vis: 'visible', exits: 1 });
  // Push stays off: neither section moves as a whole.
  expect((await anims(page, 'two')).filter((a) => a.target === 'SECTION')).toEqual([]);
  await page.waitForTimeout(1000);
  const after = await page.evaluate(() => {
    const one = document.querySelector('section[data-slide-id="one"]');
    return { held: one.classList.contains('mx-out'), vis: getComputedStyle(one).visibility,
             left: one.getAnimations({ subtree: true }).length };
  });
  expect(after).toEqual({ held: false, vis: 'hidden', left: 0 });
});

test('the new slide builds in families, in order, and every entrance fills backwards only', async ({ page }) => {
  await open(page);
  await page.keyboard.press('ArrowRight');
  const list = await anims(page, 'two');
  const first = (id) => Math.min(...list.filter((a) => a.id === id).map((a) => a.delay));
  expect(first('mx-develop')).toBeLessThan(first('mx-ink'));
  expect(first('mx-ink')).toBeLessThan(first('mx-count'));
  expect(first('mx-count')).toBeLessThan(first('mx-stamp'));
  expect(list.some((a) => a.id === 'mx-rise' && a.target === 'cap')).toBe(true);
  // The brand travels from the middle of slide one into slide two's footer.
  expect(list.some((a) => a.id === 'mx-flip')).toBe(true);
  // A build waits for its click and is never animated on arrival.
  expect(list.filter((a) => a.target === 'build')).toEqual([]);
  const entrances = list.filter((a) => /^mx-(develop|ink|count|stamp|rise|flip)$/.test(a.id));
  expect(entrances.length).toBeGreaterThan(5);
  for (const a of entrances) expect(a.fill, a.id).toBe('backwards');
  // The number counts up from zero, and lands on the real text.
  await page.evaluate(() => document.getAnimations().forEach((a) => a.pause()));
  await page.evaluate(() => document.getAnimations().forEach((a) => { if (a.effect.getComputedTiming().endTime !== Infinity) a.finish(); }));
  await expect(page.locator('#num')).toHaveText('72%');
});

test('a key press during the change lands it at once', async ({ page }) => {
  await open(page);
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(120);
  await page.keyboard.press('Shift');
  const s = await page.evaluate(() => ({
    held: document.querySelectorAll('section.mx-out').length,
    running: document.getAnimations().filter((a) => a.id.startsWith('mx-') && a.playState === 'running').length,
    ink: getComputedStyle(document.querySelector('section[data-slide-id="two"] h2')).opacity,
    num: document.getElementById('num').textContent,
  }));
  expect(s).toEqual({ held: 0, running: 0, ink: '1', num: '72%' });
});

test('rapid key presses never leave two slides held', async ({ page }) => {
  await open(page);
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight');   // two, its build, three, four
  await expect.poll(() => live(page)).toBe('four');
  expect(await page.evaluate(() => document.querySelectorAll('section.mx-out').length)).toBeLessThanOrEqual(1);
  await page.waitForTimeout(900);
  expect(await page.evaluate(() => document.querySelectorAll('section.mx-out').length)).toBe(0);
  expect(await page.evaluate(() => getComputedStyle(document.querySelector('section[data-slide-id="four"] h1')).opacity)).toBe('1');
});

test('going back fades quickly to the settled slide, every build shown, nothing replayed', async ({ page }) => {
  await open(page);
  await to(page, 'two');
  await page.keyboard.press('ArrowRight');                    // the build
  await to(page, 'three');
  await page.waitForTimeout(1200);
  await page.keyboard.press('ArrowLeft');
  await expect.poll(() => live(page)).toBe('two');
  const two = await anims(page, 'two');
  expect(two.filter((a) => a.id.startsWith('mx-'))).toEqual([]);
  // Three and two are linked, so the morph fades two's other parts in; land
  // it, and the build is already there with no transition of its own running.
  const build = await page.evaluate(() => {
    const b = document.getElementById('build');
    const css = b.getAnimations().filter((a) => a instanceof CSSTransition && a.playState === 'running').length;
    document.getAnimations().filter((a) => a.id === 'deck-morph').forEach((a) => a.finish());
    return { built: b.hasAttribute('data-built'), css, opacity: getComputedStyle(b).opacity };
  });
  expect(build).toEqual({ built: true, css: 0, opacity: '1' });
  const three = await anims(page, 'three');
  expect(three.filter((a) => a.id === 'mx-fade').map((a) => a.duration)).toEqual([280]);
});

test('reduced motion gets a 0.2 s crossfade and nothing else', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page);
  await page.keyboard.press('ArrowRight');
  const one = await anims(page, 'one'), two = await anims(page, 'two');
  expect(one.map((a) => [a.id, a.duration, a.target])).toEqual([['mx-fade', 200, 'SECTION']]);
  expect(two).toEqual([]);
});

test('a data-morph pair inside a choreo change animates once, by the morph', async ({ page }) => {
  await open(page);
  await to(page, 'two');
  await page.keyboard.press('ArrowRight');                    // the build
  await to(page, 'three');
  const dot = await page.evaluate(() => document.querySelector('section[data-slide-id="three"] .dot')
    .getAnimations().map((a) => a.id));
  expect(dot).toEqual(['deck-morph']);
  // The held copy on slide two does not show beside the traveller.
  expect(await page.evaluate(() => getComputedStyle(document.querySelector('section[data-slide-id="two"] .dot')).opacity)).toBe('0');
});

test('?motion on a choreo deck settles by 7 s', async ({ page }) => {
  await page.goto(URL + '?motion');
  const report = await page.locator('pre#motion-report').textContent({ timeout: 15000 });
  expect(report).toContain('all presented slides settle by 7s');
});

const HOOKS = '/deck-choreo-hooks.html';
async function openHooks(page) {
  await page.goto(HOOKS);
  await page.waitForFunction(() => customElements.get('deck-stage'));
  await page.waitForTimeout(300);
}
const ids = (page, sel) => page.evaluate((s) => document.querySelector(s).getAnimations().map((a) => a.id), sel);

test('an authored data-exit replaces the melt only: the new slide still builds in', async ({ page }) => {
  await openHooks(page);
  await to(page, 'two');
  expect(await ids(page, '#ink2')).toContain('mx-ink');
});

test('a data-entry element gets its authored flash and no family entrance', async ({ page }) => {
  await openHooks(page);
  await to(page, 'two');
  expect((await ids(page, '#flash')).filter((id) => id.startsWith('mx-'))).toEqual([]);
});

test('both slide-number hooks fade out and in', async ({ page }) => {
  await openHooks(page);
  await to(page, 'two');
  await page.waitForTimeout(900);
  await to(page, 'three');
  expect(await ids(page, '#num2')).toContain('mx-exit');
  expect(await ids(page, '#num3')).toContain('mx-foot');
});

test('a brand inside a travelling footer starts where the old brand was', async ({ page }) => {
  await openHooks(page);
  await to(page, 'two');
  await page.waitForTimeout(900);
  const from = await page.evaluate(() => document.getElementById('brand2').getBoundingClientRect().toJSON());
  await to(page, 'three');
  const at0 = await page.evaluate(() => {
    document.getAnimations().forEach((a) => { if (a.id === 'mx-flip') { a.pause(); a.currentTime = 0; } });
    return document.getElementById('brand3').getBoundingClientRect().toJSON();
  });
  expect(Math.abs(at0.left - from.left)).toBeLessThan(1);
  expect(Math.abs(at0.top - from.top)).toBeLessThan(1);
});

test('a second key lands authored flashes too: the exit hold drops and the entry flash ends', async ({ page }) => {
  await openHooks(page);
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => live(page)).toBe('two');
  await page.keyboard.press('Shift');
  const s = await page.evaluate(() => ({
    exiting: document.querySelectorAll('section.deck-exiting').length,
    flashing: document.querySelectorAll('.deck-flash-in-x,.deck-flash-in-y,.deck-flash-out-x,.deck-flash-out-y').length,
    running: document.getAnimations().filter((a) => a.playState === 'running' &&
      /^deck-flash-/.test(a.animationName || '')).length,
  }));
  expect(s).toEqual({ exiting: 0, flashing: 0, running: 0 });
});

test('on a linked choreo change the footer and brand travel by FLIP, not a morph fade', async ({ page }) => {
  await openHooks(page);
  for (const id of ['two', 'three']) { await to(page, id); await page.waitForTimeout(900); }
  await to(page, 'four');
  expect(await ids(page, '#foot4')).toEqual(['mx-flip']);
  expect(await ids(page, '#brand4')).not.toContain('deck-morph');
});

test('on a linked choreo change the words still enter by family, with or without a shared key', async ({ page }) => {
  await openHooks(page);
  for (const id of ['two', 'three']) { await to(page, id); await page.waitForTimeout(900); }
  await to(page, 'four');
  expect(await ids(page, '#ink4')).toEqual(['mx-ink']);
  await page.waitForTimeout(900);
  await to(page, 'five');
  expect(await ids(page, '#ink5')).toEqual(['mx-ink']);
});

test('a brand nested in a wrapper still travels by FLIP on a linked change', async ({ page }) => {
  await openHooks(page);
  for (const id of ['two', 'three', 'four']) { await to(page, id); await page.waitForTimeout(900); }
  await to(page, 'five');
  expect(await ids(page, '#brand5')).toEqual(['mx-flip']);
});

test('an element at authored opacity enters and leaves at that opacity, never 1', async ({ page }) => {
  await openHooks(page);
  await to(page, 'two');
  const ops = (sel, id) => page.evaluate(([s, i]) => document.querySelector(s).getAnimations()
    .filter((a) => a.id === i)[0].effect.getKeyframes().map((k) => Number(k.opacity)), [sel, id]);
  expect((await ops('#dim', 'mx-rise')).at(-1)).toBeCloseTo(0.5);
  await page.waitForTimeout(1200);
  await to(page, 'three');
  expect((await ops('#dim', 'mx-exit'))[0]).toBeCloseTo(0.5);
});
