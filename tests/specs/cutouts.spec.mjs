/* Cut-outs: step-builds that are fully invisible (no ghost, no hit area) until
   their click, and the mx- idle-loop library, which runs only on the slide on
   screen, is always counted as ambient, never moves a plate, and stops for
   print, ?export and reduced motion on the settled frame. */
import { test, expect } from '@playwright/test';
import { goToSlide } from './helpers.mjs';

const DECK = '/deck-cutouts.html';
const BUILDS = ['wipe', 'raise', 'arrive', 'fill'];

const ready = async (page, url = DECK) => {
  await page.goto(url);
  await page.waitForFunction(() => customElements.get('deck-stage'));
  await page.waitForTimeout(100);
};

// What a cut-out shows and whether a pointer at its centre lands on it.
const state = (page, id) => page.evaluate((id) => {
  const el = document.getElementById(id);
  const r = el.getBoundingClientRect();
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  const cs = getComputedStyle(el);
  return { opacity: cs.opacity, visibility: cs.visibility, hit: hit === el };
}, id);

// Every running mx- CSS animation: its name, the slide it is on, and its target.
const loops = (page) => page.evaluate(() => document.getAnimations()
  .filter((a) => a.animationName && a.animationName.startsWith('mx-') && a.playState === 'running')
  .map((a) => { const t = a.effect.target;
    return { name: a.animationName, slide: t.closest('section').dataset.slideId, id: t.id || t.parentElement.id,
             plate: t.matches('.mx-plate') || !!t.querySelector('.mx-plate') }; }));

const finishBuilds = (page) => page.evaluate(() => document.getAnimations().forEach((a) => {
  if (a instanceof CSSTransition) a.finish();
}));

test('each cut-out is invisible and unclickable before its click, and shown after it', async ({ page }) => {
  await ready(page);
  for (const id of BUILDS) expect(await state(page, id), id).toEqual({ opacity: '0', visibility: 'hidden', hit: false });
  for (let i = 0; i < BUILDS.length; i++) {
    await page.keyboard.press('ArrowRight');
    await finishBuilds(page);
    for (const [j, id] of BUILDS.entries()) {
      const s = await state(page, id);
      if (j <= i) expect(s, `${id} after click ${i + 1}`).toEqual({ opacity: '1', visibility: 'visible', hit: true });
      else expect(s, `${id} after click ${i + 1}`).toEqual({ opacity: '0', visibility: 'hidden', hit: false });
    }
  }
  // A back step hides the last one again, with no ghost left behind.
  await page.keyboard.press('ArrowLeft');
  await finishBuilds(page);
  expect(await state(page, 'fill')).toEqual({ opacity: '0', visibility: 'hidden', hit: false });
});

test('every mx- loop runs on the slide on screen only, and never on a plate', async ({ page }) => {
  await ready(page);
  const one = await loops(page);
  expect(one.every((l) => l.slide === 'scene')).toBe(true);
  expect([...new Set(one.map((l) => l.name))].sort()).toEqual(['mx-bob', 'mx-follow', 'mx-sand', 'mx-snow',
    'mx-spin', 'mx-spin-rev', 'mx-steam', 'mx-sway', 'mx-sweep', 'mx-sweep-light'].sort());
  // The follower lags its lead by --mx-lag: it is still inside its delay.
  const lag = await page.evaluate(() => document.getElementById('follow').getAnimations()[0].effect.getComputedTiming().delay);
  expect(lag).toBe(700);
  // With the documented defaults the follower takes its lead's period, so it stays --mx-lag behind.
  const periods = await page.evaluate(() => ['lead', 'follow'].map((id) =>
    document.getElementById(id).getAnimations()[0].effect.getComputedTiming().duration));
  expect(periods).toEqual([6000, 6000]);
  // An entrance never takes the loop's pivot: mx-arrive mx-bob turns about bob's 50% 80%, and --mx-pivot moves it.
  const origin = () => page.evaluate(() => getComputedStyle(document.getElementById('arrive')).transformOrigin);
  expect(await origin()).toBe('150px 160px');
  await page.evaluate(() => document.getElementById('arrive').style.setProperty('--mx-pivot', '0 0'));
  expect(await origin()).toBe('0px 0px');

  await goToSlide(page, 2);
  const two = await loops(page);
  expect(two.map((l) => `${l.slide}:${l.name}`).sort()).toEqual(['second:mx-spin', 'second:mx-sway']);

  await goToSlide(page, 3);
  expect((await loops(page)).filter((l) => l.plate)).toEqual([]);
});

test('a sweeping beam with a build stays hidden before its click, fades in on it and out on the back step', async ({ page }) => {
  await ready(page);
  await goToSlide(page, 4);
  const hidden = { opacity: '0', visibility: 'hidden', hit: false };
  expect(await state(page, 'beam')).toEqual(hidden);
  // The build owns opacity; the sweep dims through filter, so it can never override the fade.
  const fades = () => page.evaluate(() => document.getElementById('beam').getAnimations()
    .some((a) => a instanceof CSSTransition && a.transitionProperty === 'opacity'));
  await page.keyboard.press('ArrowRight');
  expect(await fades()).toBe(true);
  await finishBuilds(page);
  expect(await state(page, 'beam')).toEqual({ opacity: '1', visibility: 'visible', hit: true });
  await page.keyboard.press('ArrowLeft');
  expect(await fades()).toBe(true);
  await finishBuilds(page);
  expect(await state(page, 'beam')).toEqual(hidden);
});

test('?motion counts every library loop as ambient, with no LOOP lines', async ({ page }) => {
  await page.goto(`${DECK}?motion`);
  const report = await page.locator('pre#motion-report').textContent({ timeout: 20000 });
  expect(report).not.toMatch(/LOOP/);
  // sway x2, spin, spin-rev, sand, snow x3, steam x3, sweep (beam and light), follow.
  expect(report.split('\n').find((l) => l.includes('Scene]'))).toMatch(/14 ambient/);
  // The bob runs on #arrive while it is hidden: it counts at click 3, which shows it.
  expect(report.split('\n').find((l) => l.includes('Scene, click 3]'))).toMatch(/ 1 ambient/);
  expect(report.split('\n').find((l) => l.includes('Second]'))).toMatch(/2 ambient/);
  expect(report).not.toMatch(/PROBLEM/);
});

// The settled frame: every cut-out shown at rest, no loop, no snow or steam.
async function settledShot(page) {
  expect(await loops(page)).toEqual([]);
  const rest = await page.evaluate(() => [...document.querySelectorAll('section[data-slide-id="scene"] .mx-cut, #follow')].map((el) => {
    const cs = getComputedStyle(el);
    return [el.id, cs.rotate, cs.translate, cs.scale];
  }));
  for (const [id, ...props] of rest) expect(props, id).toEqual(['none', 'none', 'none']);
  // Above the nav pill, which a key press shows on screen.
  return page.screenshot({ animations: 'allow', clip: { x: 0, y: 0, width: 1920, height: 960 } });
}

test('loops stop under ?export, print and reduced motion, and all three match the settled frame', async ({ page, browser }) => {
  // At the design size, so print (which lays the slide out at 1920) and screen compare pixel for pixel.
  await page.setViewportSize({ width: 1920, height: 1080 });
  await ready(page, `${DECK}?export`);
  for (const id of BUILDS) expect((await state(page, id)).visibility).toBe('visible');
  const exported = await settledShot(page);

  await page.emulateMedia({ media: 'print' });
  await ready(page);
  for (const id of BUILDS) expect(await state(page, id), id).toMatchObject({ opacity: '1', visibility: 'visible' });
  expect(await settledShot(page)).toEqual(exported);

  const ctx = await browser.newContext({ reducedMotion: 'reduce', viewport: page.viewportSize() });
  const calm = await ctx.newPage();
  await ready(calm);
  expect(await loops(calm)).toEqual([]);
  for (let i = 0; i < BUILDS.length; i++) await calm.keyboard.press('ArrowRight');
  await calm.waitForTimeout(400);                    // the 0.2s reduced-motion fade
  expect(await settledShot(calm)).toEqual(exported);
  await ctx.close();
});
