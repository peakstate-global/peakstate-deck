/* Detached presenter notes: one extra window that mirrors the deck and drives
   its stage. The check that matters is the prediction: after every click, the
   "next click" preview must equal what the main stage then shows. */
import { test, expect } from '@playwright/test';
import { openDeck, copyPayload } from './helpers.mjs';

const DECK = '/deck-presenter.html';

/** The live slide id plus its built builds, read off the main stage. */
const actual = (page) => page.evaluate(() => {
  const s = document.querySelector('deck-stage > section[data-deck-active]');
  return [s.dataset.slideId, ...[...s.querySelectorAll('[data-built]')].map((n) => n.id)];
});
/** What each preview frame in the presenter window shows. */
const frames = (pop) => pop.evaluate(() => [...document.querySelectorAll('iframe')].map((f) => {
  const s = f.contentDocument.querySelector('section');
  return s ? [s.dataset.slideId, ...[...s.querySelectorAll('[data-built]')].map((n) => n.id)] : null;
}));

async function detach(page) {
  await page.locator('.dcx-bar [data-a="notes"]').click();
  const [pop] = await Promise.all([page.waitForEvent('popup'), page.locator('.dcx-tray [data-a="detach"]').click()]);
  await pop.waitForSelector('#note');
  return pop;
}
const settle = (pop) => pop.waitForTimeout(80);

test('the next-click preview always equals the click that follows, from either window', async ({ page }) => {
  await openDeck(page, DECK);
  const pop = await detach(page);
  const via = [
    () => page.keyboard.press('ArrowRight'),
    () => pop.keyboard.press('ArrowRight'),
    () => pop.locator('#next').click(),
    () => pop.keyboard.press('PageDown'),
    () => pop.keyboard.press(' '),
  ];
  const seen = [await actual(page)];
  for (let i = 0; i < 11; i++) {
    await settle(pop);
    const [, predicted] = await frames(pop);
    if (!predicted) break;
    await via[i % via.length]();
    await settle(pop);
    expect(await actual(page), `click ${i + 1}`).toEqual(predicted);   // fails on a mismatch or a double step
    seen.push(predicted);
  }
  expect(seen).toEqual([
    ['intro'], ['shops'], ['shops', 'solo1'], ['shops', 'solo1', 'p1', 'p2'], ['shops', 'solo1', 'p1', 'p2', 'solo2'],
    ['close'], ['close', 'quote'], ['refs'], ['appendix'],
  ]);
  await expect(pop.locator('#next')).toBeDisabled();
  await expect(pop.locator('figure .none')).toBeVisible();   // End of presentation
});

test('Back from the next slide shows every build; a grouped reveal is one click', async ({ page }) => {
  await openDeck(page, DECK);
  const pop = await detach(page);
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight');
  await settle(pop);
  expect((await frames(pop))[1]).toEqual(['shops', 'solo1', 'p1', 'p2', 'solo2']);
  await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight');
  expect(await actual(page)).toEqual(['close']);
  await pop.locator('#prev').click();
  expect(await actual(page)).toEqual(['shops', 'solo1', 'p1', 'p2', 'solo2']);
});

test('Space on a focused button and a click each act exactly once', async ({ page }) => {
  await openDeck(page, DECK);
  const pop = await detach(page);
  await pop.locator('#next').focus();
  await pop.keyboard.press(' ');
  await settle(pop);
  expect(await actual(page)).toEqual(['shops']);
  await pop.locator('#next').click();
  await settle(pop);
  expect(await actual(page)).toEqual(['shops', 'solo1']);
});

test('the note is the effective one, edits and blanks included', async ({ page }) => {
  await openDeck(page, DECK);
  await page.locator('.dcx-bar [data-a="notes"]').click();
  await page.keyboard.press('ArrowRight');
  await page.locator('.dcx-tray textarea').fill('Edited shops note.');
  const [pop] = await Promise.all([page.waitForEvent('popup'), page.locator('.dcx-tray [data-a="detach"]').click()]);
  await pop.waitForSelector('#note');
  await expect(pop.locator('#note')).toHaveText('Edited shops note.');
  await expect(page.locator('.dcx-tray')).toBeHidden();
  await page.locator('.dcx-bar [data-a="notes"]').click();   // focuses the window, never opens a second tray
  await expect(page.locator('.dcx-tray')).toBeHidden();
  await dock(pop);
  await expect(page.locator('.dcx-tray')).toBeVisible();
  await page.locator('.dcx-tray textarea').fill('');   // a blank edit is still the note
  const [pop2] = await Promise.all([page.waitForEvent('popup'), page.locator('.dcx-tray [data-a="detach"]').click()]);
  await pop2.waitForSelector('#note');
  await expect(pop2.locator('#note')).toHaveText('');
  await page.evaluate(() => document.querySelector('deck-stage').goTo(0));
  await expect(pop2.locator('#note')).toHaveText('Intro note.');
});

test('size is its own preference and sources stay separate', async ({ page }) => {
  await openDeck(page, DECK);
  await page.locator('.dcx-bar [data-a="notes"]').click();
  await page.keyboard.press('ArrowRight');
  const [pop] = await Promise.all([page.waitForEvent('popup'), page.locator('.dcx-tray [data-a="detach"]').click()]);
  await pop.waitForSelector('#note');
  await expect(pop.locator('header')).not.toContainText('Note size %');
  await pop.locator('#more').click();
  await expect(pop.locator('#size')).toHaveValue('110');
  await pop.locator('#size').fill('150'); await pop.locator('#size').press('Tab');
  await expect(pop.locator('#size')).toHaveValue('150');
  expect(await pop.locator('#note').evaluate((n) => getComputedStyle(n).fontSize)).toBe('45px');
  await pop.locator('#less').click();
  await expect(pop.locator('#size')).toHaveValue('140');
  await pop.locator('#reset').click();
  await expect(pop.locator('#size')).toHaveValue('100');
  await pop.locator('#more').click();
  await expect(pop.locator('#src')).toBeHidden();
  await pop.locator('#srcs').click();
  await expect(pop.locator('#src')).toContainText('Shops source.');
  await expect(pop.locator('#note')).not.toContainText('Shops source.');
  const prefs = await page.evaluate(() => JSON.parse(localStorage.getItem('deck-presenter-prefs')));
  expect(prefs).toEqual({ size: 110, src: true });
  expect(await page.evaluate(() => localStorage.getItem('deck-notes-layout') || '')).not.toContain('110');
});

test('opening twice focuses one window; close and reopen never grow the listeners', async ({ page, context }) => {
  await page.addInitScript(() => {
    window.__n = 0;
    const add = EventTarget.prototype.addEventListener, rm = EventTarget.prototype.removeEventListener;
    EventTarget.prototype.addEventListener = function (t, ...r) { if (t === 'slidechange') window.__n++; return add.call(this, t, ...r); };
    EventTarget.prototype.removeEventListener = function (t, ...r) { if (t === 'slidechange') window.__n--; return rm.call(this, t, ...r); };
  });
  await openDeck(page, DECK);
  const base = await page.evaluate(() => window.__n);
  await page.locator('.dcx-bar [data-a="notes"]').click();
  for (let i = 0; i < 4; i++) {
    const [pop] = await Promise.all([page.waitForEvent('popup'), page.locator('.dcx-tray [data-a="detach"]').click()]);
    await pop.waitForSelector('#note');
    expect(await page.evaluate(() => window.__n)).toBe(base + 1);
    await dock(pop);
    await expect(page.locator('.dcx-tray')).toBeVisible();
    expect(await page.evaluate(() => window.__n)).toBe(base);
  }
  await detach2(page);
  expect(context.pages().length).toBe(2);
});
const dock = (pop) => pop.close();
async function detach2(page) {
  const [pop] = await Promise.all([page.waitForEvent('popup'), page.locator('.dcx-tray [data-a="detach"]').click()]);
  await pop.waitForSelector('#note');
  return pop;
}

test('a blocked pop-up leaves the tray where it is', async ({ page }) => {
  await openDeck(page, DECK);
  await page.locator('.dcx-bar [data-a="notes"]').click();
  await page.evaluate(() => { window.open = () => null; });
  await page.locator('.dcx-tray [data-a="detach"]').click();
  await expect(page.locator('.dcx-tray')).toBeVisible();
  await expect(page.locator('.dcx-toast')).toContainText('Pop-up blocked');
});

test('presenting: no notes on the shared display, Escape in the window does nothing', async ({ page }) => {
  await openDeck(page, DECK);
  const pop = await detach(page);
  await page.locator('.dcx-bar [data-a="perform"]').click();
  await expect(page.locator('body')).toHaveClass(/dcx-performing/);
  await expect(page.locator('.dcx-tray')).toBeHidden();
  expect(await page.evaluate(() => document.body.innerText.includes('Intro note'))).toBe(false);
  await pop.keyboard.press('Escape');
  await expect(page.locator('body')).toHaveClass(/dcx-performing/);
  await pop.keyboard.press('ArrowRight');
  await settle(pop);
  expect(await actual(page)).toEqual(['shops']);
  await page.keyboard.press('Escape');
  await expect(page.locator('body')).not.toHaveClass(/dcx-performing/);
  await expect(page.locator('.dcx-tray')).toBeHidden();   // still detached: the notes do not come back on this screen
  await expect(pop.locator('#note')).toHaveText('Shops note.\nSecond line.');
});

test('a reload leaves the window saying so, and Detach reconnects the same window', async ({ page, context }) => {
  await openDeck(page, DECK);
  const pop = await detach(page);
  await page.reload();
  await page.waitForSelector('.dcx-bar');
  await expect(pop.locator('body')).toHaveClass(/stale/);
  await expect(pop.locator('#next')).toBeDisabled();
  await expect(page.locator('.dcx-tray')).toBeVisible();   // the tray was open before the reload, and is docked again
  await page.locator('.dcx-tray [data-a="detach"]').click();
  await expect(pop.locator('body')).not.toHaveClass(/stale/);
  await expect(pop.locator('#next')).toBeEnabled();
  expect(context.pages().length).toBe(2);
  await pop.locator('#next').click();
  await settle(pop);
  expect(await actual(page)).toEqual(['shops']);
});

test('a reordered pair is followed, and the stage works alone after the window closes', async ({ page }) => {
  await openDeck(page, DECK);
  const pop = await detach(page);
  await page.evaluate(() => {   // swap Close and References in the light DOM
    const st = document.querySelector('deck-stage');
    st.insertBefore(st.querySelector('[data-slide-id="refs"]'), st.querySelector('#quote').parentElement);
  });
  await page.evaluate(() => document.querySelector('deck-stage').goTo(1));
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight');
  await settle(pop);
  const [, next] = await frames(pop);
  expect(next).toBeTruthy();
  await page.keyboard.press('ArrowRight');
  expect(await actual(page)).toEqual(next);
  await pop.close();
  await expect(page.locator('.dcx-tray')).toBeVisible();
  const before = await actual(page);
  await page.keyboard.press('ArrowLeft');
  expect(await actual(page)).not.toEqual(before);
});

test('a narrow window shows only the next click; screenshots for a human', async ({ page }) => {
  await openDeck(page, DECK);
  const pop = await detach(page);
  await pop.setViewportSize({ width: 1060, height: 770 });
  await expect(pop.locator('figure').first()).toBeVisible();
  await pop.screenshot({ path: 'out/screens/presenter-wide.png' });
  await pop.setViewportSize({ width: 600, height: 800 });
  await expect(pop.locator('figure').first()).toBeHidden();
  await expect(pop.locator('figure').nth(1)).toBeVisible();
  await pop.screenshot({ path: 'out/screens/presenter-narrow.png' });
  for (const [w, h] of [[800, 600], [1440, 900]]) {
    await pop.setViewportSize({ width: w, height: h });
    const ok = await pop.evaluate(() => document.querySelector('footer').getBoundingClientRect().bottom <= innerHeight
      && document.body.scrollWidth <= innerWidth);
    expect(ok, `clipped at ${w}`).toBe(true);
  }
});

test('preview canvases fit tall and wide decks without clipping', async ({ page }) => {
  await openDeck(page, DECK);
  const pop = await detach(page);
  for (const [width, height] of [[800, 1000], [1800, 700]]) {
    await page.locator('deck-stage').evaluate((stage, [w, h]) => {
      stage.setAttribute('width', w);
      stage.setAttribute('height', h);
    }, [width, height]);
    await expect.poll(() => pop.evaluate(([w, h]) => [...document.querySelectorAll('iframe')].every((frame) => {
      const stage = frame.contentDocument.querySelector('deck-stage');
      const r = stage.getBoundingClientRect();
      return stage.offsetWidth === w && stage.offsetHeight === h &&
        r.width <= frame.clientWidth + .01 && r.height <= frame.clientHeight + .01 &&
        frame.clientWidth - r.width < 3 && frame.clientHeight - r.height < 3;
    }), [width, height])).toBe(true);
    await expect(pop.locator('footer')).toBeInViewport({ ratio: 1 });
  }
});

test('sources follow the note after a reorder in both windows', async ({ page }) => {
  await openDeck(page, DECK);
  const pop = await detach(page);
  await pop.locator('#srcs').click();
  await page.evaluate(() => {
    const st = document.querySelector('deck-stage');
    st.insertBefore(st.querySelector('[data-slide-id="refs"]'), st.querySelector('[data-slide-id="shops"]'));
  });
  await pop.locator('#next').click();
  await expect(pop.locator('#title')).toHaveText('References');
  await expect(pop.locator('#src')).toHaveText('No sources for this slide.');
  await pop.locator('#next').click();
  await expect(pop.locator('#note')).toContainText('Shops note.');
  await expect(pop.locator('#src')).toContainText('Shops source.');
  await dock(pop);
  await expect(page.locator('.dcx-tray .src span')).toHaveText('Shops source.');
});

test('presenter counts match the stage for grouped states across a skipped slide', async ({ page }) => {
  await openDeck(page, DECK);
  await page.evaluate(() => {
    const st = document.querySelector('deck-stage');
    for (const id of ['shops', 'close']) st.querySelector('[data-slide-id="' + id + '"]').dataset.stateGroup = 'one';
  });
  const pop = await detach(page);
  const next = pop.locator('figcaption').last();
  await page.locator('.dcx-bar [data-a="perform"]').click();
  await expect(pop.locator('#pos')).toHaveText('Slide 1 of 3');
  await expect(next).toHaveText('Next click · new slide 2');
  for (let i = 0; i < 4; i++) await pop.keyboard.press('ArrowRight');
  await expect(pop.locator('#pos')).toHaveText('Slide 2 of 3');
  await expect(next).toHaveText('Next click · next state of this slide');
  await pop.keyboard.press('ArrowRight');
  await expect(pop.locator('#pos')).toHaveText('Slide 2 of 3 · source slide 4');
  await expect(page.locator('deck-stage .current')).toHaveText('2');
  await expect(page.locator('deck-stage .total')).toHaveText('3');
  await pop.keyboard.press('ArrowRight');
  await expect(next).toHaveText('Next click · new slide 3');
});

test('both previews reflect brand and theme changes without advancing', async ({ page }) => {
  await openDeck(page, DECK);
  await page.addStyleTag({ content: '.deck-nobrand h1 { visibility: hidden }' });
  const pop = await detach(page);
  const headings = () => pop.evaluate(() => [...document.querySelectorAll('iframe')].map((f) => {
    const doc = f.contentDocument;
    return [f.contentWindow.getComputedStyle(doc.querySelector('h1')).visibility, doc.body.classList.contains('soft')];
  }));
  const brand = page.locator('.dcx-bar [data-a="brand"]');
  await brand.click();
  await expect.poll(headings).toEqual([['hidden', false], ['hidden', false]]);
  await page.evaluate(() => document.body.classList.add('soft'));
  await expect.poll(headings).toEqual([['hidden', true], ['hidden', true]]);
  await brand.click();
  await expect.poll(headings).toEqual([['visible', true], ['visible', true]]);
});

test('a second same-deck tab cannot take over the first presenter', async ({ page }) => {
  await openDeck(page, DECK);
  const first = await detach(page);
  const [other] = await Promise.all([
    page.waitForEvent('popup'),
    page.evaluate(() => { window.open(location.href, '_blank'); })
  ]);
  // The new tab inherited the review's open tray and its opener's session storage.
  await expect(other.locator('.dcx-tray')).toBeVisible();
  const second = await detach2(other);
  expect(await first.evaluate(() => window.name)).not.toBe(await second.evaluate(() => window.name));
  await first.locator('#next').click();
  await expect(first.locator('#note')).toContainText('Shops note.');
  await expect(second.locator('#note')).toHaveText('Intro note.');
  expect(await actual(page)).toEqual(['shops']);
  expect(await actual(other)).toEqual(['intro']);
});

async function toggleNotes(page) {
  await page.mouse.move(270, 300);
  await page.getByRole('button', { name: 'Detach notes', exact: true }).click();
}

async function openMini(page) {
  const [pop] = await Promise.all([page.waitForEvent('popup'), toggleNotes(page)]);
  await pop.waitForSelector('#note', { state: 'attached' });
  return pop;
}

test('the mini toolbar toggles notes directly during Present without exposing the dock', async ({ page }) => {
  await openDeck(page, DECK);
  const btn = page.locator('.presenter-toggle');
  await page.locator('.dcx-bar [data-a="perform"]').click();
  const pop = await openMini(page);
  await expect(btn).toHaveAttribute('aria-pressed', 'true');
  await expect(pop.locator('#note')).toHaveText('Intro note.');
  await expect(pop.locator('#dock')).toHaveCount(0);
  await pop.locator('#next').click();
  expect(await actual(page)).toEqual(['shops']);
  await Promise.all([pop.waitForEvent('close'), toggleNotes(page)]);
  await expect(btn).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('.dcx-tray')).toBeHidden();
  await expect(page.locator('body')).toHaveClass(/dcx-performing/);
  const reopened = await openMini(page);
  await expect(reopened.locator('#note')).toContainText('Shops note.');
  await reopened.close();
  await expect(btn).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('Escape');
  await expect(page.locator('.dcx-tray')).toBeHidden();
  const docked = await detach(page);
  await expect(btn).toHaveAttribute('aria-pressed', 'true');
  await Promise.all([docked.waitForEvent('close'), toggleNotes(page)]);
  await expect(page.locator('.dcx-tray')).toBeVisible();
});

test('a blocked mini toolbar popup can be retried in Present', async ({ page }) => {
  await openDeck(page, DECK);
  await page.locator('.dcx-bar [data-a="perform"]').click();
  await page.evaluate(() => { window.open = () => null; });
  await toggleNotes(page);
  await expect(page.locator('.popup-warning')).toContainText('Pop-up blocked');
  await expect(page.locator('.presenter-toggle')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('.dcx-tray')).toBeHidden();
});

// Give the real popup deterministic desktop coordinates in headless browsers.
async function screens(page, mode) {
  await page.addInitScript((mode) => {
    if (window !== window.top || window.opener) return;
    const left = { availLeft: -1600, availTop: 20, availWidth: 1600, availHeight: 950 };
    const right = { availLeft: 0, availTop: 0, availWidth: 1200, availHeight: 800 };
    window.displays = { currentScreen: right, screens: [left, right] };
    Object.defineProperty(screen, 'isExtended', { value: true });
    window.getScreenDetails = async () => {
      if (mode === 'denied') throw new Error('Denied');
      return window.displays;
    };
    const original = window.open;
    window.open = (...args) => {
      const win = original.apply(window, args);
      const box = window.box = [20, 20, 720, 550];
      ['screenX', 'screenY', 'outerWidth', 'outerHeight'].forEach((name, i) => {
        Object.defineProperty(win, name, { configurable: true, get: () => box[i] });
      });
      win.moveTo = (x, y) => { if (mode !== 'ignored') box.splice(0, 2, x, y); };
      win.resizeTo = (w, h) => { box.splice(2, 2, w, h); };
      return win;
    };
  }, mode);
}

test('centre on the other display, remember a move and resize, and swap when the slides move', async ({ page }) => {
  await screens(page, 'allowed');
  await openDeck(page, DECK);
  const pop = await openMini(page);
  await expect(pop.locator('#note')).toBeVisible();
  expect(await page.evaluate(() => window.box)).toEqual([-1330, 110, 1060, 770]);
  await pop.evaluate(() => { window.moveTo(-1510, 55); window.resizeTo(920, 700); });
  await Promise.all([pop.waitForEvent('close'), toggleNotes(page)]);
  await page.reload();
  const again = await openMini(page);
  await expect(again.locator('#note')).toBeVisible();
  expect(await page.evaluate(() => window.box)).toEqual([-1510, 55, 920, 700]);
  await Promise.all([again.waitForEvent('close'), toggleNotes(page)]);
  await page.evaluate(() => { window.displays.currentScreen = window.displays.screens[0]; });
  const swapped = await openMini(page);
  await expect(swapped.locator('#note')).toBeVisible();
  expect(await page.evaluate(() => window.box)).toEqual([140, 50, 920, 700]);
});

for (const mode of ['denied', 'ignored']) {
  test('private notes stay covered if display placement is ' + mode, async ({ page }) => {
    await screens(page, mode);
    await openDeck(page, DECK);
    await page.locator('.dcx-bar [data-a="perform"]').click();
    const pop = await openMini(page);
    await expect(pop.locator('#placement button')).toBeVisible();
    await expect(pop.locator('#placement')).toContainText('Move this window to your notes display.');
    await expect(pop.locator('#note')).toBeHidden();
    await pop.locator('#placement button').click();
    await expect(pop.locator('#note')).toBeVisible();
  });
}

test('the presenter controls have their own line across window sizes', async ({ page }) => {
  await openDeck(page, DECK);
  const pop = await detach(page);
  for (const width of [240, 280, 320, 390, 458, 700, 701, 1100]) {
    await pop.setViewportSize({ width, height: 790 });
    const fits = await pop.evaluate(() => {
      const controls = [...document.querySelectorAll('header button, header input')];
      const top = controls[0].offsetTop;
      const bottom = document.querySelector('#pos').getBoundingClientRect().bottom;
      return document.querySelector('#next').offsetTop === document.querySelector('#prev').offsetTop &&
        controls.length === 6 && top > bottom && controls.every(el =>
        el.offsetTop === top && el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth);
    });
    expect(fits, String(width)).toBe(true);
  }
});

test('editing is explicit, saves immediately and releases navigation on Done or Escape', async ({ page }) => {
  await openDeck(page, DECK);
  const pop = await detach(page);
  const editor = pop.locator('#editor');
  await pop.locator('#note').click();
  await expect(editor).toBeHidden();
  await pop.keyboard.press('ArrowRight');
  await expect(pop.locator('#note')).toContainText('Shops note.');
  await pop.locator('#edit').click();
  await expect(editor).toBeFocused();
  await editor.fill('One line.\nAnother line.');
  const before = await actual(page);
  await pop.keyboard.press('ArrowLeft');
  await pop.keyboard.press('Space');
  expect(await actual(page)).toEqual(before);
  await pop.locator('#edit').click();
  await expect(editor).toBeHidden();
  await expect(pop.locator('#note')).toBeFocused();
  await pop.keyboard.press('ArrowLeft');
  await expect(pop.locator('#note')).toHaveText('Intro note.');
  await pop.keyboard.press('ArrowRight');
  await expect(pop.locator('#note')).toHaveText('One line.\nAnother line .');
  await pop.locator('#edit').click();
  await editor.fill('');
  await pop.keyboard.press('Escape');
  await expect(pop.locator('#note')).toBeFocused();
  await pop.close();
  await expect(page.locator('.dcx-tray textarea')).toHaveValue('');
});

test('changing the slide from the main window leaves the edit on its own slide', async ({ page }) => {
  await openDeck(page, DECK);
  const pop = await detach(page);
  await pop.locator('#edit').click();
  await pop.locator('#editor').fill('New intro');
  await page.keyboard.press('ArrowRight');
  await expect(pop.locator('#editor')).toBeHidden();
  await expect(pop.locator('#note')).toContainText('Shops note.');
  await pop.keyboard.press('ArrowLeft');
  await expect(pop.locator('#note')).toHaveText('New intro');
});

test('the review export includes a presenter edit after reload', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await openDeck(page, DECK);
  const pop = await detach(page);
  await pop.locator('#edit').click();
  await pop.locator('#editor').fill('Revised opening.');
  await pop.close();
  await expect(page.locator('.dcx-tray textarea')).toHaveValue('Revised opening.');
  await page.reload();
  await expect(page.locator('.dcx-tray textarea')).toHaveValue('Revised opening.');
  await page.locator('.dcx-tray [data-a="close"]').click();
  const payload = await copyPayload(page);
  expect(payload.noteEdits).toMatchObject([{ previousNote: 'Intro note.', note: 'Revised opening.' }]);
});
