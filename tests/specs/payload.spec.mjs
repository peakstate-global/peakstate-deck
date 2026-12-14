/* The payload, the two chrome-free modes, and comment re-anchoring. */
import { test, expect } from '@playwright/test';
import { openDeck, goToSlide, currentSlide, selectOnSlide, writeComment, copyPayload,
         MINTED, RELABELLED, LEGACY } from './helpers.mjs';

test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

/** Every array in a version 3 payload that names a slide. */
const SLIDE_ARRAYS = ['comments', 'starredSlides', 'hiddenSlides', 'visibilityChanges',
                      'noteEdits', 'slideOrder'];

test('a minted deck emits a valid version 4 payload with slideId on every slide array', async ({ page }) => {
  await openDeck(page, MINTED);

  await goToSlide(page, 2);
  await selectOnSlide(page, 'the cards laid across it');
  await writeComment(page, 'Say which cards.');

  await goToSlide(page, 5);
  await page.locator('.dcx-bar [data-a="slide"]').click();
  await writeComment(page, 'This slide needs the check a reader can run.');

  await goToSlide(page, 3);
  await page.locator('body').press('s');
  await page.locator('.dcx-bar [data-a="hide"]').click();

  await page.locator('.dcx-bar [data-a="notes"]').click();
  await page.locator('.dcx-tray textarea').fill('Turn here, and let it land.');
  await page.locator('.dcx-tray [data-a="close"]').click();

  await page.locator('.dcx-bar [data-a="overview"]').click();
  await page.locator('.dcx-ovtile[data-slide="1"]').focus();
  await page.keyboard.press('Alt+ArrowRight');
  await page.locator('.dcx-ovhdr [data-a="close"]').click();

  const p = await copyPayload(page);

  expect(p.kind).toBe('deck-comments');
  expect(p.version).toBe(4);
  expect(p.slideCount).toBe(8);
  expect(p.deck.file).toBe('fixtures/deck-minted.html');
  expect(p.deck.source).toBe('fixtures/build_minted.py');
  expect(p.deck.buildHash).toBe('84c3ea6ae5e8');
  expect(typeof p.instruction).toBe('string');
  expect(new Date(p.capturedAt).toString()).not.toBe('Invalid Date');

  expect(p.openCount).toBe(2);
  expect(p.comments.map((c) => c.target).sort()).toEqual(['selection', 'slide']);
  expect(p.comments.find((c) => c.target === 'selection').quote).toBe('the cards laid across it');
  expect(p.orderChanged).toBe(true);
  expect(p.slideOrder).toHaveLength(8);
  expect(p.slideOrder[0]).toMatchObject({ position: 1, wasSlide: 2, slideId: 'the-board' });
  expect(p.slideOrder[1]).toMatchObject({ position: 2, wasSlide: 1, slideId: 'opening' });
  expect(p.starredSlides.map((s) => s.slideId)).toContain('the-pivot');
  // Version 4 lists only slides the READER hid. `costs` carries data-hidden-src, so it is
  // already hidden in the generator, needs no action, and is counted in `unchanged` instead.
  expect(p.hiddenSlides.map((h) => h.slideId).sort()).toEqual(['the-pivot']);
  expect(p.hiddenSlides.find((h) => h.slideId === 'the-pivot').inSource).toBe(false);
  expect(p.unchanged.hiddenInSource).toBe(1);
  expect(p.visibilityChanges).toHaveLength(1);
  expect(p.visibilityChanges[0]).toMatchObject({ slideId: 'the-pivot', from: 'visible', to: 'hidden' });
  expect(p.noteEdits.map((n) => n.slideId)).toEqual(['the-pivot']);
  expect(p.noteEdits[0].note).toBe('Turn here, and let it land.');

  for (const key of SLIDE_ARRAYS) {
    for (const [i, row] of (p[key] || []).entries()) {
      expect(typeof row.slideId, `${key}[${i}] carries no slideId`).toBe('string');
      expect(row.slideId.length, `${key}[${i}] has an empty slideId`).toBeGreaterThan(0);
      expect(typeof row.slideLabel, `${key}[${i}] carries no slideLabel`).toBe('string');
    }
  }
});

test('Copy clears the unsent-changes mark, and only after the payload is on the clipboard', async ({ page }) => {
  await openDeck(page, MINTED);
  const badge = page.locator('.dcx-bar .dcx-count');
  await expect(badge).toHaveText('0');
  await expect(badge).toHaveClass(/zero/);

  await goToSlide(page, 2);
  await page.locator('body').press('s');
  await expect(badge).toHaveClass(/dirty/);
  await expect(badge).toHaveText('● 0');
  await expect(page.locator('.dcx-bar [data-a="list"]'))
    .toHaveAttribute('aria-label', /Unsent changes: .*star/);

  await copyPayload(page);
  await expect(badge).not.toHaveClass(/dirty/);
  await expect(badge).toHaveText('0');
});

test('Copy refuses when nothing has changed', async ({ page }) => {
  await openDeck(page, MINTED);
  await page.locator('.dcx-bar [data-a="copy"]').click();
  await expect(page.locator('.dcx-toast')).toHaveText('Nothing to copy yet');
});

test('a legacy deck with no minted ids still emits a valid payload, with slideId absent', async ({ page }) => {
  await openDeck(page, LEGACY);

  await goToSlide(page, 2);
  await selectOnSlide(page, 'the base it was measured against');
  await writeComment(page, 'Give the base.');
  await page.locator('body').press('s');
  await page.locator('.dcx-bar [data-a="hide"]').click();

  const p = await copyPayload(page);
  expect(p.kind).toBe('deck-comments');
  expect(p.version).toBe(4);
  expect(p.slideCount).toBe(4);
  expect(p.comments).toHaveLength(1);
  expect(p.comments[0].slide).toBe(2);
  expect(p.comments[0].slideLabel).toBe('What we found');
  expect(p.starredSlides).toHaveLength(1);
  expect(p.hiddenSlides).toHaveLength(1);

  for (const key of SLIDE_ARRAYS) {
    for (const [i, row] of (p[key] || []).entries()) {
      // The key is simply omitted. Never empty, and never the label wearing an
      // id's name, which would send the agent to the wrong slide.
      expect('slideId' in row && row.slideId !== undefined,
        `${key}[${i}] carries a slideId on an unminted deck`).toBe(false);
      expect(typeof row.slideLabel, `${key}[${i}] carries no slideLabel to fall back to`).toBe('string');
    }
  }
});

test('a comment survives the slide it is on being relabelled', async ({ page }) => {
  await openDeck(page, MINTED);
  await goToSlide(page, 5);
  await selectOnSlide(page, 'The provenance mark');
  await writeComment(page, 'Name the thing it stamps.');

  // The next build renames slide 5 from "The stamp" to "Confabulation stamp".
  // Same deck-file, so the same stored review, and the same minted id.
  await openDeck(page, RELABELLED);
  await expect(page.locator('.dcx-bar .dcx-count')).toHaveText(/1/);

  await page.locator('.dcx-bar [data-a="list"]').click();
  // .item also covers the unsent-changes and orphan rows, so name the comment.
  const item = page.locator('.dcx-panel .item:not(.dirtyrow):not(.orphanrow)').first();
  await expect(item, 'the comment orphaned when the heading was rewritten')
    .not.toContainText('ORPHANED');
  await expect(page.locator('.dcx-panel .orphanrow')).toHaveCount(0);
  // The record keeps the label it was WRITTEN about. The deck now says
  // "Confabulation stamp"; the comment still says what the reader saw.
  await expect(item.locator('.slide')).toHaveText('Slide 5 · The stamp');

  const p = await copyPayload(page);
  expect(p.comments).toHaveLength(1);
  expect(p.comments[0].slideId).toBe('the-stamp');
  expect(p.comments[0].slide).toBe(5);
  expect(p.orphanedComments || []).toHaveLength(0);
});

test('?export renders no review chrome at all', async ({ page }) => {
  await page.goto(`${MINTED}?export`);
  await page.waitForSelector('deck-stage > section[data-deck-active]');
  await expect(page.locator('.dcx')).toHaveCount(0);
  await expect(page.locator('.dcx-bar')).toHaveCount(0);
});

test('?audit renders no review chrome at all', async ({ page }) => {
  await page.goto(`${MINTED}?audit`);
  await page.waitForSelector('deck-stage > section[data-deck-active]');
  await expect(page.locator('.dcx')).toHaveCount(0);
});

test('presentation mode hides the bar, and Escape brings it back', async ({ page }) => {
  await openDeck(page, MINTED);
  await expect(page.locator('.dcx-bar')).toBeVisible();
  await page.locator('.dcx-bar [data-a="perform"]').click();
  await expect(page.locator('body')).toHaveClass(/dcx-performing/);
  await expect(page.locator('.dcx-bar')).toBeHidden();
  await expect(page.locator('.dcx-count')).toBeHidden();

  await page.locator('body').press('Escape');
  await expect(page.locator('body')).not.toHaveClass(/dcx-performing/);
  await expect(page.locator('.dcx-bar')).toBeVisible();
});

test('S does nothing while presenting', async ({ page }) => {
  await openDeck(page, MINTED);
  await page.locator('.dcx-bar [data-a="perform"]').click();
  await page.locator('body').press('s');
  await page.locator('body').press('Escape');
  await expect(page.locator('.dcx-bar [data-a="star"]')).toHaveAttribute('aria-pressed', 'false');
});

/* ── the stored shape carries a version ───────────────────────────────────
   A review lives only in localStorage and outlives the build it was written
   against. Before this, the stored state announced nothing about its shape, so
   a change to a field's meaning would merge silently into the new defaults and
   look fine while meaning something else. These cover the two cases that lose
   a reader's work if they go wrong: a review written before versioning, and one
   written by a build newer than the runtime opening it. */

/** Plant a saved review under the key the runtime reads, then load the deck.
 *  `labels` is filled in from the deck itself unless the caller sets it: a real
 *  saved review always carries that snapshot, and without it re-anchoring
 *  correctly refuses to place a number-keyed record — which is a different
 *  behaviour from the one these tests are about. */
async function seedReview(page, url, stored) {
  await page.goto(url);                       // an origin to write localStorage against
  await page.evaluate(({ u, s }) => {
    const file = document.querySelector('meta[name="deck-file"]')?.content;
    if (!s.labels) {
      s.labels = {};
      [...document.querySelectorAll('deck-stage > section')].forEach((sec, i) => {
        s.labels[i + 1] = sec.dataset.slideId || sec.dataset.screenLabel;
      });
    }
    localStorage.setItem('deckComments:' + (file || new URL(u).pathname), JSON.stringify(s));
  }, { u: page.url(), s: stored });
  await page.goto(url);
  await page.waitForSelector('.dcx-bar');
}

function readStored(page) {
  return page.evaluate(() => {
    const file = document.querySelector('meta[name="deck-file"]')?.content;
    return JSON.parse(localStorage.getItem('deckComments:' + (file || location.pathname)) || '{}');
  });
}

test('an unversioned review is adopted, not discarded, and stamped', async ({ page }) => {
  await seedReview(page, MINTED, {
    comments: [{ at: 1, slide: 2, slideLabel: 'The board', text: 'kept', body: 'kept', status: 'new' }],
    starred: { 3: true },
  });
  // The reader's work survives the bump; that is the whole point of the seam.
  const payload = await copyPayload(page);
  expect(payload.commentCount, 'a pre-version review must not be dropped').toBe(1);
  expect(payload.stateVersion).toBe(3);

  const stored = await readStored(page);
  expect(stored.v, 'the shape is stamped once it has been read').toBe(3);
  expect(stored.starred, 'a number-keyed star migrates to its slide id').toEqual({ 'the-pivot': true });
});

test('a review from a newer build keeps its unknown fields', async ({ page }) => {
  await seedReview(page, MINTED, {
    v: 99,
    comments: [{ at: 2, slide: 2, slideLabel: 'The board', text: 'future', body: 'future', status: 'new' }],
    somethingWeDoNotKnowAbout: { keep: 'me' },
  });
  const stored = await readStored(page);
  // Opening a deck on an older build and closing it again must not strip work
  // the reader did on a newer one.
  expect(stored.v, 'a newer shape is not downgraded').toBe(99);
  expect(stored.somethingWeDoNotKnowAbout, 'unknown fields are preserved')
    .toEqual({ keep: 'me' });
});

test('an answered comment opens as a thread, and a follow-up reopens it with follow_up[]', async ({ page }) => {
  await openDeck(page, MINTED);
  await goToSlide(page, 5);
  await page.locator('.dcx-bar [data-a="slide"]').click();
  await writeComment(page, 'Say what the stamp proves.');
  const at = await page.evaluate(() => {
    const k = Object.keys(localStorage).find((x) => x.startsWith('deckComments:'));
    return JSON.parse(localStorage.getItem(k)).comments[0].at;
  });

  // The build embeds review-resolutions.json; here the test embeds it.
  const res = JSON.stringify({ resolutions: [{ at, status: 'addressed', note: 'It proves the date only.' }] });
  await page.route('**/deck-minted.html', async (route) => {
    const body = (await (await route.fetch()).text()).replace('</head>',
      `<script type="application/json" id="deck-resolutions">${res}</script></head>`);
    await route.fulfill({ body, contentType: 'text/html' });
  });
  await openDeck(page, MINTED);

  await page.locator('.dcx-bar [data-a="list"]').click();
  const thread = page.locator('.dcx-panel .cthread');
  await expect(thread.locator('.ctwho')).toHaveText(['You', 'Response']);
  await expect(thread).toContainText('It proves the date only.');
  await expect(page.locator('.dcx-panel [data-a="edit"]')).toHaveText('Edit original');

  // Settled: nothing open travels.
  let p = await copyPayload(page);
  expect(p.openCount).toBe(0);

  await thread.locator('textarea').fill('And the author?');
  await thread.locator('.ctsave').click();
  await expect(page.locator('.dcx-panel .cthread .ctwho')).toHaveText(['You', 'Response', 'You']);

  // On the slide, the lit Slide comment control opens the same thread, as in peakstate-brief.
  await page.locator('.dcx-bar [data-a="list"]').click();
  await goToSlide(page, 5);
  await page.locator('.dcx-bar [data-a="slide"]').click();
  await expect(page.locator('.dcx-pop .ctwho')).toHaveText(['You', 'Response', 'You']);
  await page.locator('.dcx-pop .cthread textarea').fill('And the date format?');
  await page.locator('.dcx-pop .cthread .ctsave').click();
  await expect(page.locator('.dcx-pop .ctwho')).toHaveText(['You', 'Response', 'You', 'You']);

  // A follow-up the response has not seen yet is edited in place, and the edit survives a reload.
  await page.locator('.dcx-pop .ctedit').nth(1).click();
  // While it is edited, the edit owns the only Save: the reply box and its Save hide.
  await expect(page.locator('.dcx-pop .cthread > textarea')).toBeHidden();
  await expect(page.locator('.dcx-pop .ctsave')).toBeHidden();
  const editSave = page.locator('.dcx-pop .ctedit.on');
  await expect(editSave).toHaveText('Save');
  expect(await editSave.evaluate((b) => getComputedStyle(b).backgroundColor)).toBe('rgb(169, 61, 26)');
  await page.locator('.dcx-pop .ctmsg textarea').fill('And the date format, please?');
  await editSave.click();
  await expect(page.locator('.dcx-pop .cthread')).toContainText('And the date format, please?');
  await expect(page.locator('.dcx-pop .cthread > textarea')).toBeVisible();
  await expect(page.locator('.dcx-pop .ctsave')).toBeVisible();
  await page.locator('.dcx-pop [data-a="cancel"]').click();
  await openDeck(page, MINTED);

  p = await copyPayload(page);
  expect(p.openCount).toBe(1);
  expect(p.comments[0]).toMatchObject({
    status: 'new', resolutionNote: 'It proves the date only.',
    follow_up: ['And the author?', 'And the date format, please?'],
  });
});

test('a follow-up and a whole thread can be deleted, after a confirm', async ({ page }) => {
  await openDeck(page, MINTED);
  await goToSlide(page, 5);
  await page.locator('.dcx-bar [data-a="slide"]').click();
  await writeComment(page, 'Say what the stamp proves.');
  const stored = () => page.evaluate(() => {
    const k = Object.keys(localStorage).find((x) => x.startsWith('deckComments:'));
    return JSON.parse(localStorage.getItem(k)).comments;
  });
  const at = (await stored())[0].at;
  const res = JSON.stringify({ resolutions: [{ at, status: 'addressed', note: 'It proves the date only.' }] });
  await page.route('**/deck-minted.html', async (route) => {
    const body = (await (await route.fetch()).text()).replace('</head>',
      `<script type="application/json" id="deck-resolutions">${res}</script></head>`);
    await route.fulfill({ body, contentType: 'text/html' });
  });
  await openDeck(page, MINTED);
  await goToSlide(page, 5);
  await page.locator('.dcx-bar [data-a="slide"]').click();
  for (const t of ['And the author?', 'And the date format?']) {
    await page.locator('.dcx-pop .cthread > textarea').fill(t);
    await page.locator('.dcx-pop .cthread .ctsave').click();
  }
  await expect(page.locator('.dcx-pop .ctwho')).toHaveText(['You', 'Response', 'You', 'You']);

  // One click arms it, the second deletes: the first follow-up goes, the second stays.
  const del = page.locator('.dcx-pop .ctdel[data-del="0"]');
  await del.click();
  await expect(del).toHaveText('Confirm delete');
  await expect(page.locator('.dcx-pop .ctwho')).toHaveCount(4);
  await del.click();
  await expect(page.locator('.dcx-pop .ctwho')).toHaveText(['You', 'Response', 'You']);
  expect((await stored())[0].thread.map((m) => m.text)).toEqual(['And the date format?']);
  let p = await copyPayload(page);
  expect(p.comments[0].follow_up).toEqual(['And the date format?']);

  // Deleting the comment itself takes the whole thread, from the page and the payload.
  const delAll = page.locator('.dcx-pop .ctdel[data-del="c"]');
  await delAll.click();
  await delAll.click();
  await expect(page.locator('.dcx-pop')).toHaveCount(0);
  expect(await stored()).toEqual([]);
  await openDeck(page, MINTED);
  await page.locator('.dcx-bar [data-a="star"]').click();   // something to copy
  p = await copyPayload(page);
  expect(p.comments).toEqual([]);
});

test('presenting never lands on a hidden last slide', async ({ page }) => {
  await openDeck(page, MINTED);
  await goToSlide(page, 8);
  await page.locator('.dcx-bar [data-a="hide"]').click();
  // Slide 7 is hidden in the fixture's source, so 6 is the last visible slide.
  await goToSlide(page, 6);
  await page.locator('.dcx-bar [data-a="perform"]').click();
  await page.locator('body').press('ArrowRight');
  await page.waitForTimeout(200);
  expect(await currentSlide(page)).toBe(6);
});

test('presenting marks hidden slides for the runtime to pass over, and leaving clears it', async ({ page }) => {
  await openDeck(page, MINTED);
  await page.locator('.dcx-bar [data-a="perform"]').click();
  // Slide 7 is hidden in the fixture's source.
  await expect(page.locator('deck-stage > section').nth(6)).toHaveAttribute('data-deck-pass', '');
  await expect(page.locator('deck-stage > section[data-deck-pass]')).toHaveCount(1);
  await page.locator('body').press('Escape');
  await expect(page.locator('deck-stage > section[data-deck-pass]')).toHaveCount(0);
});

test('Present clears comment highlights across slides and restores the review preference', async ({ page }) => {
  await openDeck(page);
  await selectOnSlide(page, 'opening line');
  await writeComment(page, 'Check the opening.');
  await goToSlide(page, 2);
  await selectOnSlide(page, 'the cards laid across it');
  await writeComment(page, 'Explain the cards.');
  const { comments } = await readStored(page);
  const res = JSON.stringify({ resolutions: [{ at: comments[1].at, status: 'addressed', note: 'Added.' }] });
  await page.route('**/deck-minted.html', async (route) => {
    const body = (await (await route.fetch()).text()).replace('</head>',
      `<script type="application/json" id="deck-resolutions">${res}</script></head>`);
    await route.fulfill({ body, contentType: 'text/html' });
  });
  await openDeck(page);
  const marks = () => page.evaluate(() => [...CSS.highlights.keys()].filter(k => k.startsWith('deck-comment')));
  const present = page.locator('.dcx-bar [data-a="perform"]');
  await expect.poll(marks).toEqual(['deck-comment']);
  await present.click();
  expect(await marks()).toEqual([]);
  await goToSlide(page, 2);
  expect(await marks()).toEqual([]);
  await page.keyboard.press('Escape');
  await expect.poll(marks).toEqual(['deck-comment-replied']);
  await page.locator('.dcx-bar [data-a="marks"]').click();
  await present.click();
  await goToSlide(page, 1);
  await page.keyboard.press('Escape');
  expect(await marks()).toEqual([]);
  expect((await readStored(page)).showMarks).toBe(false);
  await page.locator('.dcx-bar [data-a="marks"]').click();
  expect(await marks()).toEqual(['deck-comment']);
  expect((await readStored(page)).comments).toEqual(comments);
});
