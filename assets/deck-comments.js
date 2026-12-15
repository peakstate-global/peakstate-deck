/* ═══════════════════════════════════════════════════════════════════════════
   DECK COMMENTS — the /html-brief selection-comment contract, for a deck.

   Select text on any slide, or click "Comment slide", write a note, then hit
   Copy to put one JSON payload on the clipboard. The payload carries the deck's
   identity and build stamp, so the JSON alone tells Claude which build was
   reviewed and where each note belongs.

   Self-contained on purpose: one file to copy into any deck-stage deck. It
   injects its own styles and never rewrites slide markup — highlights are
   painted with the CSS Custom Highlight API, so the slide DOM is untouched and
   the overflow audit cannot be disturbed.

   Hidden under ?export, ?audit and print, so it can never reach a leave-behind.
   Comments live in localStorage, keyed by the deck's path.
   ═══════════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  if (/[?&](export|audit)\b/.test(location.search)) return;

  function el(t, c) { var e = document.createElement(t); if (c) e.className = c; return e; }
  function meta(n) { var m = document.querySelector('meta[name="' + n + '"]'); return m ? m.content : ''; }
  function norm(s) { return String(s).replace(/\s+/g, ' ').trim(); }

  var DECK = {
    title: (document.title || '').split('·')[0].trim(),
    file: meta('deck-file') || location.pathname,
    source: meta('deck-source') || '',
    build: meta('deck-build') || '',
    buildHash: meta('deck-build-hash') || '',
    resolutions: meta('deck-resolutions') || '',
    // Where the deck is published, so a payload copied from either copy names
    // both. The meta tag is stamped by whatever publishes the deck and carries
    // the stable address; a deck opened from a web server without it falls back
    // to the page it was read on.
    url: meta('deck-url') || (/^https?:$/.test(location.protocol) ? location.origin + location.pathname : '')
  };

  var KEY = 'deckComments:' + (DECK.file || location.pathname);

  /* ── the stored shape carries a version, so it can be changed later ───────
     A review is the reader's work, held only in localStorage, and it outlives
     the deck build it was written against. The exported payload has said
     `version: 4` for a while; the STORED state said nothing, so a change to its
     shape had no way to announce itself. An old review would merge field by
     field into the new defaults and look fine while meaning something else —
     the quiet half of the same fault `labels` was added to fix for slides.

     STATE_VERSION is the shape, not the feature set: bump it only when an
     existing field changes meaning or goes away, and add the step that carries
     old data across. Adding a new field with a sane default needs no bump,
     because Object.assign below already fills it in.

     Nothing is ever discarded. A review from a NEWER runtime keeps its unknown
     fields — Object.assign preserves them and save() writes them back — so
     opening a deck on an older build and closing it again does not quietly
     strip the reader's work. */
  var STATE_VERSION = 3;
  var MIGRATIONS = {
    /* 0 → 1: the state before it was versioned. No field changed meaning at the
       bump, so this only stamps it; the entry exists to make the shape of a
       future migration obvious rather than to do work. */
    0: function (old) { return old; },
    /* 1 → 2: `hidden` was keyed by slide POSITION, so a reorder left each flag
       on whichever slide moved into its place. It is now keyed by slide id.
       Each number resolves to the id that held it: through the saved label
       snapshot when the reader never reordered (that snapshot is the build
       they hid against, and it survives a rebuild), otherwise through this
       build's own order, because a hide set before the reorder was set on the
       build's numbering and the old code never moved it. This runs before the
       stored order is applied, so slides() is still in build order. */
    1: function (old) { old.hidden = byIdFromNumbers(old, old.hidden); return old; },
    /* 2 → 3: the same fault and the same fix for `starred` and `noteEdits`. A
       note edit keyed by number was also compared with the note of whichever
       slide held that number in the build, so its previousNote was another
       slide's note once the reader reordered. */
    2: function (old) {
      // Stars and note edits are made on the slide in view, and the saved label
      // snapshot records which slide sat at each number, reorder or not. Build
      // order can be a later rebuild's order, so it is the fallback only.
      old.starred = byIdFromNumbers(old, old.starred, true);
      old.noteEdits = byIdFromNumbers(old, old.noteEdits, true);
      return old;
    }
  };
  // Resolve a number-keyed bag to slide ids, as the 1 → 2 note above describes.
  function byIdFromNumbers(old, h, labelsFirst) {
    var out = {};
    var byNo = old.labels && (labelsFirst || !old.orderIds) ? old.labels : null;
    var build = slides().map(idOf);
    Object.keys(h || {}).forEach(function (n) {
      var id = byNo ? byNo[n] : build[n - 1];
      if (id) out[id] = h[n];
    });
    return out;
  }
  function migrate(stored) {
    var from = typeof stored.v === 'number' ? stored.v : 0;
    if (from > STATE_VERSION) {
      // Written by a newer runtime. Read it, keep every field, change nothing.
      try { console.warn('deck review saved by a newer build (v' + from + '); left as it is'); } catch (e) {}
      return stored;
    }
    while (from < STATE_VERSION) {
      var step = MIGRATIONS[from];
      if (!step) break;             // no path: leave the data alone rather than mangle it
      stored = step(stored) || stored;
      from += 1;
    }
    stored.v = Math.max(from, typeof stored.v === 'number' ? stored.v : 0);
    return stored;
  }

  var state = { v: STATE_VERSION,
               comments: [], showMarks: true, showBrand: true, noteEdits: {}, trayOpen: false, hidden: {},
               starred: {}, order: null, dirty: false,
               ovStarredOnly: false, ovShowHidden: true };
  try {
    var stored = JSON.parse(localStorage.getItem(KEY) || '{}');
    var storedV = typeof stored.v === 'number' ? stored.v : 0, had = Object.keys(stored).length;
    state = Object.assign(state, migrate(stored));
    // Write the migrated shape back at once, so it never migrates twice. Not
    // through save(): that would replace the label snapshot reanchor() still
    // needs to read.
    if (had && storedV < STATE_VERSION) {
      state.v = STATE_VERSION;
      localStorage.setItem(KEY, JSON.stringify(state));
    }
  } catch (e) {}
  function save() {
    state.labels = labelSnapshot();
    if (typeof state.v !== 'number' || state.v < STATE_VERSION) state.v = STATE_VERSION;
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {}
  }

  /* ── re-anchoring: slide identity is the LABEL, never the number ─────────
     Everything the reader stores used to be keyed by slide number, and a deck
     is generated: insert one slide near the front and every number after it
     shifts. The stored records then sit on whichever slide inherited their
     number, which is how a comment written about the pivot ended up painted on
     a bias board, and how a hide set on one slide hid a different one.

     So each save also records `labels` — the number-to-label map of the build
     it was saved against. On load we compare that snapshot with the deck in
     front of us and move every record to wherever its label now lives. A record
     whose label is gone is NOT guessed at: it is parked as an orphan, shown in
     the list under its own heading, and never painted on an innocent slide. */
  function labelSnapshot() {
    var out = {};
    slides().forEach(function (sec, i) { out[i + 1] = idOf(sec); });
    return out;
  }
  function reanchor() {
    var now = {}, dupes = {};
    slides().forEach(function (sec, i) {
      [idOf(sec), labelOf(sec)].forEach(function (k) {
        if (!k) return;
        if (now[k] !== undefined && now[k] !== i + 1) dupes[k] = true;
        else now[k] = i + 1;
      });
    });
    var was = state.labels || null;
    var moved = 0, orphaned = 0;

    // Comments carry their own label already, so they re-anchor on their own.
    (state.comments || []).forEach(function (c) {
      if (!c.slideId && !c.slideLabel) return;         // nothing to anchor to
      var to = (c.slideId && now[c.slideId]) || now[c.slideLabel];
      if (to) { if (c.slide !== to) { c.slide = to; moved++; } delete c.orphan; }
      else if (!c.orphan) { c.orphan = true; orphaned++; }
    });

    // hidden, starred and note edits are keyed by slide id, so each moves with
    // its slide on its own. An id this build no longer has is dropped: never
    // guessed onto another slide.
    ['hidden', 'starred', 'noteEdits'].forEach(function (bag) {
      var kept = {};
      Object.keys(state[bag] || {}).forEach(function (id) {
        if (now[id] !== undefined && !dupes[id]) kept[id] = state[bag][id]; else orphaned++;
      });
      state[bag] = kept;
    });

    // An order instruction describes a deck that no longer exists.
    if (state.order && was && state.order.length !== slides().length) state.order = null;

    if (moved || orphaned) { state.labels = labelSnapshot(); save(); }
    return { moved: moved, orphaned: orphaned };
  }
  // Any unsent change makes the deck dirty: a comment, a rewritten note, a
  // star, a slide shown or hidden, a new order. Copying the payload clears it,
  // so the count badge answers "does this need resubmitting?" at a glance.
  function saveReview() { state.dirty = true; state.lastEdit = Date.now(); save(); render(); }
  function touch() { saveReview(); presenterSync(); }

  var HL_OK = typeof CSS !== 'undefined' && CSS.highlights && typeof Highlight === 'function';

  /* ── resolutions ──────────────────────────────────────────────────────────
     Claude ticks a comment off by writing it into the deck's resolutions file,
     which the build embeds as a JSON block. Each entry is keyed by the comment's
     `at` timestamp — so EDITING A COMMENT CHANGES `at` AND THE TICK FALLS OFF,
     which is exactly what should happen when the user changes what they meant. */
  var RES = {}, RESALL = {};
  (function () {
    var tag = document.getElementById('deck-resolutions');
    if (!tag) return;
    try {
      var data = JSON.parse(tag.textContent) || {};
      /* The list is the contract. An object keyed by `at` (a shape an agent once
         wrote from the old instruction wording) is read too, so a misshaped file
         never silently drops every reply and locks the reader's comments. */
      var list = Array.isArray(data.resolutions) ? data.resolutions
        : Object.keys(data).map(function (k) {
            var r = data[k] || {};
            return { at: k, status: r.status, note: r.note, build: r.build, seen: r.seen };
          });
      list.forEach(function (r) {
        if (!r || !r.at) return;
        RES[r.at] = r;                                   // the latest one sets the status
        (RESALL[r.at] = RESALL[r.at] || []).push(r);     // every one is a turn in the thread
      });
    } catch (e) {}
  })();
  function resolutionFor(c) { return RES[c.at] || null; }

  /* ── speaker notes ────────────────────────────────────────────────────────
     The deck ships its notes as a JSON block. The tray shows the note for the
     slide on screen, lets it be edited, and carries only the EDITED ones back
     in the payload, so the generator can be updated from the same round trip. */
  var NOTES = [];
  (function () {
    var tag = document.getElementById('speaker-notes');
    if (!tag) return;
    try { NOTES = JSON.parse(tag.textContent) || []; } catch (e) {}
  })();
  function originalNote(n) {
    for (var i = 0; i < NOTES.length; i++) if (NOTES[i].index === n) return NOTES[i].note || '';
    return '';
  }
  /* The sources field: provenance the presenter can consult and never says.
     #slide-sources, an array of {index, sources} keyed like the notes. Read
     only, shown in the tray under the note, and never in noteEdits, so it can
     not leak into the speaker notes on the round trip. */
  var SOURCES = [];
  (function () {
    var tag = document.getElementById('slide-sources');
    if (!tag) return;
    try { SOURCES = JSON.parse(tag.textContent) || []; } catch (e) {}
  })();
  function sourcesFor(sec) {
    var n = buildNo(sec);
    for (var i = 0; i < SOURCES.length; i++) if (SOURCES[i].index === n) return SOURCES[i].sources || '';
    return '';
  }
  /* Stars and note edits are keyed by the id of the slide at position n, and
     the generator's note is the one written for that slide's place in the
     build, so neither follows the position after a reorder. */
  function keyAt(n) { return idOf(slideNode(n)); }
  function origNoteAt(n) { var s = slideNode(n); return originalNote(s ? buildNo(s) : n); }
  function editAt(n) { return (state.noteEdits || {})[keyAt(n)]; }
  function writeNote(n, value) {
    if (value === origNoteAt(n)) delete state.noteEdits[keyAt(n)];
    else state.noteEdits[keyAt(n)] = value;
  }
  function noteFor(n) {
    var e = editAt(n);
    return e === undefined ? origNoteAt(n) : e;
  }
  /* A follow-up the reader adds after Claude's answer reopens the comment, so
     it travels in the next Copy whatever its status was. `seen` on the
     resolution is how many follow-ups that answer already covers. */
  function followUps(c) { return (c.thread || []).map(function (m) { return m.text; }); }
  function statusOf(c) {
    var r = resolutionFor(c);
    if (!r) return 'new';
    return followUps(c).length > (r.seen || 0) ? 'new' : (r.status || 'addressed');
  }
  function isOpen(c) { var st = statusOf(c); return st === 'new' || st === 'question'; }

  /* ── styles ─────────────────────────────────────────────────────────── */
  var css = el('style');
  css.textContent = [
    '.dcx,.dcx *{box-sizing:border-box}',
    '.dcx{position:fixed;z-index:2147483000;font-family:"Inter",system-ui,sans-serif}',
    // The bar floats over the deck's own content, so it rests until it is
    // wanted. It never goes below legible, and it wakes on hover and on
    // keyboard focus, so it is not a mouse-only affordance.
    '.dcx-bar{top:16px;right:16px;display:flex;align-items:center;gap:2px;',
    '  background:rgba(14,10,8,.92);border:1px solid rgba(245,240,232,.16);border-radius:12px;',
    '  padding:5px 6px;box-shadow:0 6px 24px rgba(0,0,0,.4);opacity:.62;',
    '  transition:opacity .18s ease-out}',
    '.dcx-bar:hover,.dcx-bar:focus-within,.dcx-bar.awake{opacity:1}',
    '.dcx-bar .pos{font:500 11px/1 "JetBrains Mono",monospace;letter-spacing:.1em;',
    '  color:#8B8079;padding:0 9px 0 5px;white-space:nowrap}',
    '.dcx-bar button{appearance:none;border:0;background:transparent;color:#F5F0E8;cursor:pointer;',
    '  font:500 13px/1 "Inter",system-ui,sans-serif;padding:8px 9px;border-radius:8px;',
    '  display:flex;align-items:center;gap:7px}',
    '.dcx-bar button.word{padding:8px 12px}',
    '.dcx-bar svg{width:16px;height:16px;stroke:currentColor;stroke-width:1.5;fill:none;',
    '  stroke-linecap:round;stroke-linejoin:round;flex:none}',
    '.dcx-bar button.on{background:rgba(169,61,26,.92)}',
    '.dcx-bar .lead{font-size:9px;line-height:1;color:#F5F0E8}',
    // display:flex above beats the UA rule for [hidden], so a control that hides
    // itself off a build needs this or it never goes away.
    '.dcx-bar button[hidden]{display:none}',
    '.dcx-bar button:hover{background:rgba(245,240,232,.12)}',
    '.dcx-bar button.off{color:#8B8079}',
    '.dcx-bar .dcx-count{font-family:"JetBrains Mono",monospace;font-size:12px;color:#0E0A08;',
    '  background:#D0B561;border-radius:999px;padding:3px 8px;min-width:22px;text-align:center}',
    '.dcx-bar .dcx-count.zero{background:rgba(245,240,232,.18);color:#F5F0E8}',
    '.dcx-bar .sep{width:1px;height:20px;background:rgba(245,240,232,.16);margin:0 4px}',
    '.dcx-pop{background:#0E0A08;border:1px solid rgba(245,240,232,.2);border-radius:10px;',
    '  padding:12px;width:392px;box-shadow:0 10px 40px rgba(0,0,0,.55);',
    // A long thread scrolls inside the popover, never past the viewport; 76px keeps the bar clear.
    '  max-height:calc(100vh - 76px);overflow:auto;overscroll-behavior:contain}',
    '.dcx-pop .q{font:400 12px/1.5 "JetBrains Mono",monospace;color:#D0B561;max-height:66px;',
    '  overflow:hidden;margin-bottom:9px;border-left:2px solid #A93D1A;padding-left:9px}',
    '.dcx-pop textarea{width:100%;height:94px;resize:vertical;background:#1A1614;color:#F5F0E8;',
    '  border:1px solid rgba(245,240,232,.2);border-radius:6px;padding:9px;',
    '  font:400 14px/1.45 "Inter",system-ui,sans-serif}',
    '.dcx-pop textarea:focus{outline:2px solid #A93D1A;outline-offset:0}',
    '.dcx-pop .hint{font:400 11px/1.4 "Inter",sans-serif;color:#8B8079;margin:8px 2px 0}',
    '.dcx-row{display:flex;gap:8px;justify-content:flex-end;align-items:center;margin-top:9px}',
    '.dcx-row button{appearance:none;border:1px solid rgba(245,240,232,.2);background:transparent;',
    '  color:#F5F0E8;border-radius:6px;padding:7px 13px;cursor:pointer;',
    '  font:500 13px/1 "Inter",sans-serif}',
    '.dcx-row button:hover{background:rgba(245,240,232,.1)}',
    '.dcx-row button.pri{background:#A93D1A;border-color:#A93D1A}',
    '.dcx-row button.ghost{margin-right:auto;border-color:rgba(245,240,232,.14);color:#B5A899}',
    '.dcx-row button.danger{background:#A93D1A;border-color:#A93D1A;color:#fff}',
    '.dcx-panel{top:60px;right:16px;width:430px;max-height:calc(100vh - 76px);overflow:auto;',
    '  overscroll-behavior:contain;',
    '  background:rgba(14,10,8,.97);border:1px solid rgba(245,240,232,.16);border-radius:10px;',
    '  padding:10px;box-shadow:0 10px 40px rgba(0,0,0,.5)}',
    '.dcx-panel .item{border-top:1px solid rgba(245,240,232,.12);padding:11px 4px;cursor:pointer;',
    '  border-radius:6px}',
    '.dcx-panel .item:hover{background:rgba(245,240,232,.06)}',
    '.dcx-panel .item:first-child{border-top:0}',
    '.dcx-panel .slide{font:500 11px/1 "JetBrains Mono",monospace;letter-spacing:.14em;',
    '  text-transform:uppercase;color:#D0B561}',
    '.dcx-panel .quote{font:400 12px/1.5 "JetBrains Mono",monospace;color:#8B8079;margin-top:6px;',
    '  border-left:2px solid #A93D1A;padding-left:8px}',
    '.dcx-panel .body{font:400 14px/1.45 "Inter",sans-serif;color:#F5F0E8;margin-top:7px;',
    '  white-space:pre-wrap}',
    '.dcx-panel .acts{float:right;display:flex;gap:6px;align-items:center}',
    '.dcx-panel .acts span{color:#8B8079;font:500 11px/1 "Inter",sans-serif;cursor:pointer;',
    '  border:1px solid rgba(245,240,232,.16);border-radius:5px;padding:5px 8px}',
    '.dcx-panel .acts span:hover{color:#F5F0E8}',
    '.dcx-panel .acts span.danger{color:#fff;background:#A93D1A;border-color:#A93D1A}',
    '.dcx-panel .item.done{opacity:.5}',
    '.dcx-panel .tick{font:600 11px/1 "JetBrains Mono",monospace;letter-spacing:.1em;',
    '  border-radius:5px;padding:5px 8px;margin-left:8px}',
    '.dcx-panel .tick.addressed{background:rgba(208,181,97,.2);color:#D0B561}',
    '.dcx-panel .tick.wontfix{background:rgba(245,240,232,.12);color:#B5A899}',
    '.dcx-panel .tick.question{background:rgba(169,61,26,.25);color:#E0876A}',
    // A comment Claude has answered reads as a conversation, as in peakstate-brief.
    '.dcx-panel .item.done > :not(.cthread){opacity:.5}',
    '.dcx-panel .item.done{opacity:1}',
    '.dcx .cthread{margin-top:8px;display:flex;flex-direction:column;gap:6px;cursor:default}',
    '.dcx .ctmsg{border-left:2px solid rgba(245,240,232,.18);padding:2px 0 2px 9px}',
    '.dcx .ctmsg.ctreply{border-left-color:#D0B561}',
    '.dcx .ctwho{display:block;font:600 10px/1.4 "JetBrains Mono",monospace;letter-spacing:.1em;',
    '  text-transform:uppercase;color:#8B8079}',
    '.dcx .cttext{font:400 13px/1.45 "Inter",sans-serif;color:#F5F0E8;white-space:pre-wrap}',
    '.dcx .ctnone{color:#8B8079}',
    '.dcx .ctlabel{font:500 11px/1.4 "Inter",sans-serif;color:#B5A899;margin-top:4px}',
    '.dcx .cthread textarea{width:100%;min-height:54px;resize:vertical;background:rgba(245,240,232,.06);',
    '  border:1px solid rgba(245,240,232,.18);border-radius:8px;color:#F5F0E8;padding:7px 9px;',
    '  font:400 13px/1.45 "Inter",sans-serif}',
    '.dcx .cthread button{align-self:flex-end;appearance:none;border:0;border-radius:8px;cursor:pointer;',
    '  background:#A93D1A;color:#fff;font:500 12px/1 "Inter",sans-serif;padding:7px 12px}',
    '.dcx .cthread button:is(.ctedit,.ctdel){background:none;color:#B5A899;padding:3px 0 0;cursor:pointer;',
    '  font:500 11px/1.4 "Inter",sans-serif;text-decoration:underline}',
    '.dcx .cthread button:is(.ctedit,.ctdel):hover{color:#F5F0E8}',
    '.dcx .cthread button.ctdel{margin-left:12px}',
    // Armed for its second click, the same red as every other confirm in the review.
    '.dcx .cthread button.ctdel.danger{color:#fff;background:#A93D1A;text-decoration:none;padding:3px 8px}',
    // The list row already carries its own Delete for the whole comment.
    '.dcx-panel .cthread button.ctdel[data-del="c"]{display:none}',
    // While a follow-up is being edited it owns the only Save: the reply box hides.
    '.dcx .cthread button.ctedit.on{background:#A93D1A;color:#fff;text-decoration:none;padding:7px 12px;',
    '  font:500 12px/1 "Inter",sans-serif;margin-top:6px;display:block;margin-left:auto}',
    '.dcx .cthread button.ctedit.on:hover{filter:brightness(1.1)}',
    '.dcx .cthread.editing > :is(.ctlabel, textarea, .ctsave){display:none}',
    '.dcx-panel .empty{color:#8B8079;font-size:13px;padding:16px 6px;text-align:center;line-height:1.5}',
    // The notes panel. Bottom (default): notes and sources side by side, 66/34,
    // height dragged from the top edge. Side: a column 20% of the window wide,
    // full height, sources behind their own toggle. deck-stage shrinks the
    // slide to the space left (setReserve), so the panel never covers it.
    '.dcx-tray{left:0;right:0;bottom:0;height:280px;display:flex;flex-direction:column;',
    '  background:rgba(14,10,8,.97);border-top:1px solid rgba(245,240,232,.18);padding:14px 20px 16px;',
    '  box-shadow:0 -8px 30px rgba(0,0,0,.45)}',
    '.dcx-tray .grip{position:absolute;left:0;right:0;top:-5px;height:11px;cursor:ns-resize;touch-action:none}',
    '.dcx-tray .grip::after{content:"";position:absolute;left:50%;top:4px;width:44px;height:3px;',
    '  margin-left:-22px;border-radius:2px;background:rgba(245,240,232,.28)}',
    '.dcx-tray .grip:hover::after,.dcx-tray .grip.drag::after{background:#D0B561}',
    '.dcx-tray .hdr{flex:none;display:flex;align-items:center;gap:8px 12px;margin-bottom:9px}',
    '.dcx-tray .hdr b{font:500 11px/1.3 "JetBrains Mono",monospace;letter-spacing:.18em;',
    '  text-transform:uppercase;color:#D0B561}',
    '.dcx-tray .hdr .edited{font:500 10px/1 "JetBrains Mono",monospace;letter-spacing:.14em;',
    '  color:#0E0A08;background:#D0B561;border-radius:4px;padding:4px 7px}',
    '.dcx-tray .hdr .sp{margin-left:auto;display:flex;flex-wrap:wrap;gap:8px}',
    '.dcx-tray .hdr .sp > *{appearance:none;background:none;font:500 11px/1 "Inter",sans-serif;',
    '  color:#8B8079;cursor:pointer;border:1px solid rgba(245,240,232,.16);border-radius:5px;padding:6px 9px}',
    '.dcx-tray .hdr .sp > *:hover{color:#F5F0E8}',
    '.dcx-tray .hdr .sp > [aria-pressed="true"]{color:#F5F0E8;background:rgba(208,181,97,.18);border-color:#D0B561}',
    '.dcx-tray .bd{flex:1;min-height:0;display:flex;gap:16px}',
    '.dcx-tray .nt{flex:0 0 calc(66% - 8px);min-width:0;display:flex}',
    '.dcx-tray textarea{flex:1;width:100%;min-height:0;resize:none;background:#1A1614;',
    '  color:#F5F0E8;border:1px solid rgba(245,240,232,.2);border-radius:6px;padding:10px;',
    '  font:400 14px/1.55 "Inter",system-ui,sans-serif}',
    '.dcx-tray textarea:focus{outline:2px solid #A93D1A}',
    '.dcx-tray .src{flex:1 1 0;min-width:0;min-height:0;overflow:auto;overscroll-behavior:contain;',
    '  font:400 13px/1.55 "Inter",system-ui,sans-serif;color:#C9BFB4;',
    '  border-left:3px solid #8B8079;padding:4px 0 4px 12px;white-space:pre-wrap}',
    '.dcx-tray .src b{display:block;font:500 10px/1 "JetBrains Mono",monospace;letter-spacing:.16em;',
    '  text-transform:uppercase;color:#8B8079;margin-bottom:6px}',
    '.dcx-tray .src.none span{color:#8B8079}',
    '.dcx-tray.side{left:auto;top:0;width:20vw;height:auto!important;border-top:0;',
    '  border-left:1px solid rgba(245,240,232,.18);box-shadow:-8px 0 30px rgba(0,0,0,.45);padding:16px 14px}',
    '.dcx-tray.side .grip{display:none}',
    '.dcx-tray.side .hdr{flex-wrap:wrap}',
    '.dcx-tray.side .hdr .sp{margin-left:0}',
    '.dcx-tray.side .bd{flex-direction:column;gap:12px}',
    '.dcx-tray.side .nt{flex:1 1 0;min-height:120px}',
    '.dcx-tray.side .src{flex:0 1 auto;max-height:45%}',
    '.dcx-tray.side:not(.showsrc) .src{display:none}',
    '.dcx-tray:not(.side) [data-a="srcs"]{display:none}',
    // The bar and the comment list step left of the side column, never over it.
    'body.dcx-notes-side .dcx-bar,body.dcx-notes-side .dcx-panel{right:calc(20vw + 16px)}',
    '.dcx-toast{bottom:24px;left:50%;transform:translateX(-50%);background:#D0B561;color:#0E0A08;',
    '  font:600 13px/1 "Inter",sans-serif;padding:11px 18px;border-radius:999px;opacity:0;',
    '  transition:opacity .18s;pointer-events:none}',
    '.dcx-toast.show{opacity:1}',
    '.dcx-bar button.on{background:#A93D1A}',
    '.dcx-pan .item.orphan{opacity:.75;border-left:3px solid #D0B561;padding-left:9px}',
    '.dcx-panel .item.orphanrow{cursor:default;background:rgba(208,181,97,.10);',
    '  border-left:3px solid #D0B561;padding-left:9px}',
    '.dcx-pan .item.orphan .slide{color:#D0B561}',
    '.dcx-hidden-badge{top:16px;left:16px;font:600 11px/1 "JetBrains Mono",monospace;',
    '  letter-spacing:.18em;color:#0E0A08;background:#D0B561;border-radius:4px;padding:7px 11px}',
    'deck-stage > section[data-hidden]{filter:brightness(.3) grayscale(.6)}', /* dim = darken, never a light wash */
    'body.dcx-performing .dcx{display:none!important}',
    'body.dcx-performing deck-stage > section[data-hidden]{opacity:1;filter:none}',
    /* ── overview ─────────────────────────────────────────────────────── */
    '.dcx-ov{inset:0;background:rgba(10,8,6,.99);overflow:auto;padding:0 24px 48px}',
    '.dcx-ovhdr{position:sticky;top:0;z-index:2;display:flex;align-items:baseline;gap:10px 14px;',
    '  flex-wrap:wrap;background:rgba(10,8,6,.99);padding:18px 2px 14px;margin-bottom:6px}',
    '.dcx-ovhdr b{font:500 11px/1 "JetBrains Mono",monospace;letter-spacing:.18em;',
    '  text-transform:uppercase;color:#D0B561}',
    '.dcx-ovhdr .hint{font:400 12px/1.5 "Inter",sans-serif;color:#8B8079;max-width:640px;',
    '  flex:0 0 auto;min-width:0}',
    '.dcx-ovhdr .hint summary{cursor:pointer;color:#B5A899;list-style:none;',
    '  font:500 11px/1 "Inter",sans-serif;padding:6px 9px;border-radius:5px;',
    '  border:1px solid rgba(245,240,232,.14)}',
    '.dcx-ovhdr .hint summary::-webkit-details-marker{display:none}',
    '.dcx-ovhdr .hint summary:hover{color:#F5F0E8;background:rgba(245,240,232,.08)}',
    '.dcx-ovhdr .hint[open]{flex:1 1 100%;order:9;padding-top:4px}',
    '.dcx-ovhdr .sp{margin-left:auto;display:flex;flex-wrap:wrap;gap:8px;align-self:center;',
    '  align-items:center}',
    '.dcx-ovhdr .sp .rule{width:1px;align-self:stretch;margin:2px 2px;',
    '  background:rgba(245,240,232,.16)}',
    '.dcx-ovhdr .sp span{font:500 11px/1 "Inter",sans-serif;color:#B5A899;cursor:pointer;',
    '  border:1px solid rgba(245,240,232,.18);border-radius:5px;padding:7px 10px}',
    '.dcx-ovhdr .sp span:hover{color:#F5F0E8;background:rgba(245,240,232,.08)}',
    '.dcx-ovhdr .sp span:focus-visible{outline:3px solid #D0B561;outline-offset:2px}',
    '.dcx-ovhdr .sp span[aria-pressed="true"]{color:#0E0A08;background:#D0B561;',
    '  border-color:#D0B561}',
    '.dcx-ovhdr .build{font:400 10px/1.5 "JetBrains Mono",monospace;letter-spacing:.06em;',
    '  color:#7A6E60;margin-left:14px;white-space:nowrap}',
    '.dcx-ovhdr .count{font:500 11px/1 "JetBrains Mono",monospace;letter-spacing:.12em;',
    '  color:#B5A899;white-space:nowrap}',
    '.dcx-ovgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(268px,1fr));',
    '  gap:18px;max-width:1520px;margin:0 auto}',
    '.dcx-ovtile{position:relative;border:0;background:transparent;padding:0;cursor:pointer}',
    '.dcx-ovtile .dcx-ovthumb{border:2px solid rgba(245,240,232,.14);transition:border-color .15s}',
    '.dcx-ovtile:hover .dcx-ovthumb{border-color:rgba(245,240,232,.34)}',
    '.dcx-ovtile:focus-visible{outline:3px solid #D0B561;outline-offset:3px;border-radius:6px}',
    '.dcx-ovtile.starred .dcx-ovthumb{border-color:#D0B561}',
    '.dcx-ovtile.dragging{opacity:.35}',
    '.dcx-ovtile.over{border-color:#A93D1A}',
    '.dcx-ovtop{display:flex;align-items:center;gap:6px;margin-bottom:6px;min-height:26px}',
    '.dcx-ovtop .btns{opacity:0;transition:opacity .12s ease-out}',
    '.dcx-ovtile:hover .dcx-ovtop .btns,.dcx-ovtile:focus-within .dcx-ovtop .btns,',
    '.dcx-ovtop .btns:focus-within{opacity:1}',
    '.dcx-ovtop button svg{width:14px;height:14px;stroke:currentColor;stroke-width:1.5;',
    '  fill:none;stroke-linecap:round;stroke-linejoin:round;display:block}',
    '.dcx-ovtop .pos{font:600 12px/1 "JetBrains Mono",monospace;color:#F5F0E8}',
    '.dcx-ovtop .pos em{font-style:normal;color:#D0B561;font-size:10px;letter-spacing:.1em}',
    '.dcx-ovtop .btns{margin-left:auto;display:flex;gap:3px}',
    '.dcx-ovtop button{appearance:none;border:1px solid rgba(245,240,232,.18);background:transparent;',
    '  color:#F5F0E8;border-radius:5px;padding:4px 6px;cursor:pointer;font:400 13px/1 "Inter",sans-serif;',
    '  position:relative;display:inline-flex;align-items:center;gap:2px}',
    '.dcx-ovtop button:hover{background:rgba(245,240,232,.12)}',
    '.dcx-ovtop button:focus-visible{outline:2px solid #D0B561;outline-offset:2px}',
    '.dcx-ovtop button[aria-pressed="true"]{background:#D0B561;border-color:#D0B561;color:#0E0A08}',
    '.dcx-ovtop button i{font-style:normal;font:600 9px/1 "JetBrains Mono",monospace;',
    '  margin-left:3px;color:#D0B561}',
    '.dcx-ovthumb{position:relative;overflow:hidden;border-radius:5px;background:#1A1614}',
    '.dcx-ovstage{position:absolute;top:0;left:0;transform-origin:0 0;pointer-events:none}',
    '.dcx-ovtile.ishidden .dcx-ovthumb{filter:brightness(.3) grayscale(.6)}',
    '.dcx-ovlabel{font:400 11px/1.35 "Inter",sans-serif;color:#B5A899;margin-top:7px}',
    '.dcx-ovflags{display:flex;flex-wrap:wrap;align-items:center;gap:4px;margin-top:5px;',
    '  min-height:1px}',
    '.dcx-ovflags span{display:inline-block;width:auto;height:auto;',
    '  font:600 8px/1 "JetBrains Mono",monospace;letter-spacing:.09em;',
    '  border-radius:2px;padding:1px 4px 2px}',
    '.dcx-ovflags .dcx-f-st{background:#D0B561;color:#0E0A08}',
    '.dcx-ovflags .dcx-f-hd{background:rgba(245,240,232,.16);color:#F5F0E8}',
    '.dcx-ovflags .dcx-f-mv{background:rgba(169,61,26,.35);color:#E0876A}',
    '.dcx-ovflags .dcx-f-pr{background:rgba(208,181,97,.9);color:#0E0A08}',
    '.dcx-ovflags .dcx-f-cm{background:rgba(208,181,97,.22);color:#D0B561}',
    '.dcx-ovflags .dcx-f-fo{background:rgba(245,240,232,.16);color:#F5F0E8}',
    /* Kept on screen against the filter, because the reader is acting on it. */
    '.dcx-ovtile.filtered{border-style:dashed;opacity:.72}',
    '.dcx-noteedit{position:fixed;z-index:2147483647;right:26px;bottom:26px;width:520px;',
    '  background:#141210;border:1px solid rgba(245,240,232,.22);border-radius:10px;',
    '  padding:13px;box-shadow:0 18px 60px rgba(0,0,0,.6)}',
    '.dcx-noteedit .hd{display:flex;justify-content:space-between;align-items:center;',
    '  font:400 12px/1.4 "JetBrains Mono",monospace;color:#B5A899;margin-bottom:9px}',
    '.dcx-noteedit .edited{font-size:9px;letter-spacing:.13em;color:#0E0A08;',
    '  background:#D0B561;border-radius:3px;padding:2px 5px 3px}',
    '.dcx-noteedit textarea{width:100%;height:190px;resize:vertical;background:#1A1614;',
    '  color:#F5F0E8;border:1px solid rgba(245,240,232,.2);border-radius:6px;padding:9px;',
    '  font:400 14px/1.5 "Inter",system-ui,sans-serif}',
    '.dcx-noteedit .ft{display:flex;justify-content:space-between;margin-top:9px;',
    '  font:400 12px/1 "JetBrains Mono",monospace}',
    '.dcx-noteedit .ft span{cursor:pointer;color:#B5A899;padding:5px 9px;border-radius:5px}',
    '.dcx-noteedit .ft span:hover{background:rgba(245,240,232,.1);color:#F5F0E8}',
    '.dcx-ovempty{grid-column:1/-1;color:#B5A899;font:400 14px/1.6 "Inter",sans-serif;',
    '  text-align:center;padding:48px 12px}',
    /* Dirty: gold PLUS a filled dot and a worded title, because colour alone
       is not a signal a colour-blind reader can read. */
    '.dcx-bar .dcx-count.dirty{background:#D0B561;color:#0E0A08;font-weight:700}',
    '.dcx-panel .item.dirtyrow{cursor:default;background:rgba(208,181,97,.12);',
    '  border:1px solid rgba(208,181,97,.4);border-radius:7px;margin-bottom:8px}',
    '.dcx-panel .item.dirtyrow .t{font:600 11px/1 "JetBrains Mono",monospace;letter-spacing:.14em;',
    '  color:#D0B561}',
    '.dcx-panel .item.dirtyrow .w{font:400 13px/1.45 "Inter",sans-serif;color:#F5F0E8;margin-top:6px}',
    '@media print{.dcx{display:none!important}}'
  ].join('\n');
  document.head.appendChild(css);

  // Painted, not wrapped: no element is inserted, so nothing reflows.
  if (HL_OK) {
    var hlCss = el('style');
    hlCss.textContent =
      '::highlight(deck-comment){background:rgba(208,181,97,.30);' +
      'text-decoration:underline;text-decoration-color:#D0B561;text-underline-offset:4px}' +
      // Answered: no fill, so it stops asking for attention, but still
      // underlined, because clicking it is how the reader finds the reply.
      '::highlight(deck-comment-replied){text-decoration:underline dotted;' +
      'text-decoration-color:#D0B561;text-decoration-thickness:2px;text-underline-offset:4px}';
    document.head.appendChild(hlCss);
  }

  /* ── icons ────────────────────────────────────────────────────────────────
     Inline SVG at one stroke weight, in currentColor, so hover, focus, the
     dimmed state and the pressed state all reach the glyph as well as the
     button. Emoji cannot do any of that: they render differently on every
     platform, carry a colour nobody chose, and sit at whatever weight the
     font decides. */
  var ICON = {
    comment: '<path d="M20.5 11.5a7.5 7.5 0 0 1-7.5 7.5H8.6L4.5 21.8a.4.4 0 0 1-.6-.35V17.6'
           + 'A7.5 7.5 0 0 1 8.4 4h4.6a7.5 7.5 0 0 1 7.5 7.5Z"/>',
    eye:     '<path d="M2 12s3.8-6.5 10-6.5S22 12 22 12s-3.8 6.5-10 6.5S2 12 2 12Z"/>'
           + '<circle cx="12" cy="12" r="2.6"/>',
    brandOn: '<path d="m12 2.6 9.4 9.4-9.4 9.4L2.6 12Z" fill="currentColor"/>',
    brandOff:'<path d="m12 2.6 9.4 9.4-9.4 9.4L2.6 12Z"/>',
    starOn:  '<path d="m12 2.8 2.85 6.05 6.55.85-4.8 4.6 1.2 6.6L12 17.75 6.2 20.9l1.2-6.6'
           + '-4.8-4.6 6.55-.85Z" fill="currentColor"/>',
    starOff: '<path d="m12 2.8 2.85 6.05 6.55.85-4.8 4.6 1.2 6.6L12 17.75 6.2 20.9l1.2-6.6'
           + '-4.8-4.6 6.55-.85Z"/>',
    /* a page with a slash through it, per the brief */
    hidden:  '<path d="M6 3.2h7.2L18 8v12.8H6Z"/><path d="M13 3.2V8h5"/><path d="m4.6 21 15-18"/>',
    /* a page with lines on it */
    note:    '<path d="M6 3.2h7.2L18 8v12.8H6Z"/><path d="M13 3.2V8h5"/>'
           + '<path d="M9 12.4h6M9 16h4"/>',
    detach:  '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M13 4v16M6 9h4m-4 4h3m7-4h2m-2 4h2m-2 3h1"/>',
    grid:    '<rect x="3.2" y="4.2" width="7.2" height="6.2" rx="1.1"/>'
           + '<rect x="13.6" y="4.2" width="7.2" height="6.2" rx="1.1"/>'
           + '<rect x="3.2" y="13.6" width="7.2" height="6.2" rx="1.1"/>'
           + '<rect x="13.6" y="13.6" width="7.2" height="6.2" rx="1.1"/>',
    play:    '<path d="M6.4 3.6 19.6 12 6.4 20.4Z" fill="currentColor" stroke-linejoin="round"/>',
    copy:    '<rect x="9" y="9" width="11.4" height="11.4" rx="2.2"/>'
           + '<path d="M15 5.2V4.6a2 2 0 0 0-2-2H5.6a2 2 0 0 0-2 2V13a2 2 0 0 0 2 2h.6"/>',
    pinOn:   '<path d="M7 3.4h10v13l-5-3.2-5 3.2Z" fill="currentColor"/>',
    pinOff:  '<path d="M7 3.4h10v13l-5-3.2-5 3.2Z"/>'
  };

  function svg(name) {
    return '<svg viewBox="0 0 24 24" aria-hidden="true" data-icon="' + name + '">'
      + ICON[name] + '</svg>';
  }
  // Swap a button's glyph without disturbing any word beside it.
  function setIcon(btn, name) {
    var i = btn.querySelector('svg');
    if (i) i.outerHTML = svg(name);
    else btn.insertAdjacentHTML('afterbegin', svg(name));
  }

  /* ── chrome ─────────────────────────────────────────────────────────── */
  var bar = el('div', 'dcx dcx-bar');
  bar.innerHTML =
    /* Four groups, in the order the deck's owner set: what this slide says,
       then what this slide is, then the deck, then the round trip. Words only
       on the three controls that leave the slide you are looking at. */
    '<span class="pos" aria-hidden="true">&ndash;</span>' +
    '<button data-a="slide" title="Write the slide comment for this slide">' + svg('comment') + ' Slide comment</button>' +
    (HL_OK ? '<button data-a="marks" title="Show or hide comment highlights">' + svg('eye') + '</button>' : '') +
    '<button data-a="brand" title="Show or hide the branding on every slide">' + svg('brandOn') + '</button>' +
    '<span class="sep"></span>' +
    '<button data-a="star" aria-pressed="false" title="Star this slide (S)">' + svg('starOff') + '</button>' +
    '<button data-a="hide" title="Hide this slide from performance mode">' + svg('hidden') + '</button>' +
    '<button data-a="notes" title="Speaker notes for this slide">' + svg('note') + '</button>' +
    '<button data-a="primary" title="Make this state the page that prints">' + svg('pinOff') + '</button>' +
    '<span class="sep"></span>' +
    '<button data-a="overview" class="word" title="Overview: every slide, with star, hide and reorder">' + svg('grid') + ' Overview</button>' +
    '<button data-a="perform" class="word" title="Performance mode: full screen, no editing, Esc to exit">' + svg('play') + ' Present</button>' +
    '<span class="sep"></span>' +
    '<button data-a="list" title="Show all comments"><span class="dcx-count zero">0</span></button>' +
    '<button data-a="copy" class="word" title="Copy the payload for Claude">' + svg('copy') + ' Copy</button>';
  document.body.appendChild(bar);

  var panel = el('div', 'dcx dcx-panel');
  panel.style.display = 'none';
  document.body.appendChild(panel);

  var tray = el('div', 'dcx dcx-tray');
  tray.style.display = 'none';
  tray.innerHTML = '<div class="grip" aria-hidden="true" title="Drag to make the notes taller or shorter"></div>' +
    '<div class="hdr"><b></b><span class="edited" hidden>EDITED</span>' +
    '<span class="sp">' +
    '<button type="button" data-a="detach" title="Open the notes in their own window, to move to your private display">Detach</button>' +
    '<button type="button" data-a="side" aria-pressed="false" title="Show the notes as a column on the right">Side column</button>' +
    '<button type="button" data-a="srcs" aria-pressed="false" title="Show the sources under the notes in the column">Show sources</button>' +
    '<span data-a="revert">Revert</span><span data-a="close">Close</span></span></div>' +
    '<div class="bd"><div class="nt"><textarea placeholder="Speaker notes for this slide"></textarea></div>' +
    '<div class="src"><b>Sources \u00b7 not spoken</b><span></span></div></div>';
  document.body.appendChild(tray);

  /* Notes layout: one record for every deck in this browser, so each deck
     opens its notes the way the reader last left them. Which slide's note is
     open, and whether the panel is open, stay per deck in `state`. */
  var LAYOUT_KEY = 'deck-notes-layout';
  var layout = { mode: 'bottom', h: 280, src: false };
  try { Object.assign(layout, JSON.parse(localStorage.getItem(LAYOUT_KEY) || '{}')); } catch (e) {}
  function saveLayout() {
    try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout)); } catch (e) {}
  }
  // ponytail: fixed limits; 140px keeps the header and three lines, 75% keeps the slide readable.
  function clampH(h) {
    return Math.round(Math.max(140, Math.min(window.innerHeight * 0.75, +h || 280)));
  }
  // Size the panel and hand the space it covers back to deck-stage, which
  // rescales the slide into what is left. Closed or presenting: no reserve.
  function layoutTray() {
    var open = state.trayOpen && !performing && !detached;
    var side = layout.mode === 'side';
    tray.classList.toggle('side', side);
    tray.classList.toggle('showsrc', !!layout.src);
    tray.style.height = side ? '' : clampH(layout.h) + 'px';
    document.body.classList.toggle('dcx-notes-side', open && side);
    tray.querySelector('[data-a="side"]').setAttribute('aria-pressed', side ? 'true' : 'false');
    tray.querySelector('[data-a="srcs"]').setAttribute('aria-pressed', layout.src ? 'true' : 'false');
    var st = document.querySelector('deck-stage');
    if (st && typeof st.setReserve === 'function') {
      st.setReserve(!open ? null : side ? { right: tray.offsetWidth } : { bottom: tray.offsetHeight });
    }
  }
  window.addEventListener('resize', function () { if (state.trayOpen) layoutTray(); });
  var grip = tray.querySelector('.grip');
  grip.addEventListener('pointerdown', function (e) {
    if (e.button !== 0) return;
    e.preventDefault();
    grip.setPointerCapture(e.pointerId);
    grip.classList.add('drag');
    var y0 = e.clientY, h0 = tray.offsetHeight;
    function move(ev) { layout.h = clampH(h0 + (y0 - ev.clientY)); layoutTray(); }
    function up() {
      grip.classList.remove('drag');
      grip.removeEventListener('pointermove', move);
      grip.removeEventListener('pointerup', up);
      grip.removeEventListener('pointercancel', up);
      saveLayout();
    }
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', up);
    grip.addEventListener('pointercancel', up);
  });
  tray.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    e.preventDefault(); e.stopPropagation();
    state.trayOpen = false; save(); paintTray();
  }, true);
  ['keydown', 'keyup', 'keypress'].forEach(function (t) {
    tray.addEventListener(t, function (e) { e.stopPropagation(); }, true);
  });
  tray.addEventListener('mousedown', function (e) { e.stopPropagation(); });
  tray.addEventListener('input', function (e) {
    if (e.target.tagName !== 'TEXTAREA') return;
    var cur = currentSlide();
    writeNote(cur.index, e.target.value);
    touch(); paintTray(true);
  });
  tray.addEventListener('click', function (e) {
    var t = e.target.closest && e.target.closest('[data-a]');
    var a = t && t.dataset.a;
    if (a === 'close') { state.trayOpen = false; save(); paintTray(); }
    if (a === 'detach') openPresenter();
    if (a === 'side') { layout.mode = layout.mode === 'side' ? 'bottom' : 'side'; saveLayout(); layoutTray(); }
    if (a === 'srcs') { layout.src = !layout.src; saveLayout(); layoutTray(); }
    if (a === 'revert') {
      delete state.noteEdits[keyAt(currentSlide().index)]; touch(); paintTray();
      say('Note reverted');
    }
  });

  /* ── detached presenter notes ─────────────────────────────────────────────
     Detach opens ONE same-origin window that this runtime builds and feeds. It
     is a remote control and a mirror: the main stage stays the single authority
     (next, prev, goTo, key), and every click is planned by the stage's own
     peek(), so what the window predicts is what the click does. Nothing here is
     sent to the window by message, so speaker text never goes to a wildcard
     target, and nothing about it (handle, position, preview) enters the review
     payload. Display preferences and the window rectangle stay local. */
  var PREF_KEY = 'deck-presenter-prefs';
  var pref = { size: 100, src: false };
  try { Object.assign(pref, JSON.parse(localStorage.getItem(PREF_KEY) || '{}')); } catch (e) {}
  function savePref() { try { localStorage.setItem(PREF_KEY, JSON.stringify(pref)); } catch (e) {} }
  var detached = null;   // { win, doc, ... } while a presenter window is live

  var PRES_CSS = [
    'html,body{margin:0}',
    'body{background:#181615;color:#fffaf1;font:16px/1.3 system-ui,sans-serif;box-sizing:border-box;height:100dvh;',
    '  padding:14px clamp(8px,4vw,24px);display:grid;grid-template-columns:minmax(0,1fr);gap:12px;grid-template-rows:auto auto minmax(0,1fr) auto auto;overflow:hidden}',
    'header,footer{display:flex;align-items:center;gap:10px;flex-wrap:wrap}',
    'header .tools{flex:0 0 100%;display:grid;gap:clamp(3px,1.3vw,8px);grid-template-columns:1fr 1.15fr 1fr 1.35fr 1.8fr 1.35fr}',
    'header .tools>*{min-width:0;width:100%;box-sizing:border-box;min-height:32px;padding:4px 0;border-radius:7px;',
    '  font-size:clamp(10px,3.6vw,14px);text-align:center;white-space:nowrap}',
    '#size{appearance:textfield}#size::-webkit-inner-spin-button,#size::-webkit-outer-spin-button{appearance:none;margin:0}',
    '#edit{color:#e5c36e}#edit[aria-pressed=true]{background:#e5c36e;color:#181615}',
    'header{padding-bottom:10px;border-bottom:1px solid #3e3934}',
    'footer{padding-top:10px;border-top:1px solid #3e3934}',
    'h1{font-size:20px;margin:0;min-width:0;flex:1 1 0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.pos{color:#d6cbbc;font-size:15px}',
    'input{width:4.2em;background:#262321;border:1px solid #5a534c;border-radius:8px;padding:7px 6px;text-align:right}',
    'button,input{font:600 15px system-ui,sans-serif;color:inherit}',
    'button{background:#363331;border:0;padding:9px 15px;border-radius:10px;cursor:pointer;min-height:38px}',
    'button:hover:not(:disabled){background:#4a4643}button:disabled{opacity:.4;cursor:default}',
    'button[aria-pressed="true"]{background:#5c4f26}',
    '#next{background:#e5c36e;color:#1e1c19}#next:disabled{background:#363331;color:inherit}',
    'body.placing>:not(#placement){visibility:hidden}',
    '#placement{position:fixed;inset:0;display:grid;place-content:center;justify-items:center;gap:16px;padding:24px;text-align:center}',
    ':focus-visible{outline:3px solid #e5c36e;outline-offset:2px}',
    'article{display:grid;grid-template-columns:1fr 1fr;gap:16px;width:100%;min-width:0;justify-self:center;',
    '  max-width:calc((100dvh - 300px)*var(--ratio)*2 + 16px)}',
    'figure{margin:0;min-width:0}',
    'figcaption{color:#e5c36e;font-size:14px;font-weight:650;margin:0 0 6px}',
    '.fr{position:relative;aspect-ratio:var(--ratio);background:#fff;border-radius:6px;overflow:hidden}',
    '.fr iframe{display:block;width:100%;height:100%;border:0;pointer-events:none}',
    '.fr .none{position:absolute;inset:0;display:grid;place-items:center;background:#262321;color:#d6cbbc;font-size:18px}',
    '.fr .none[hidden]{display:none}',
    '.warn{color:#d6cbbc;font-size:12px;margin:4px 0 0;min-height:1em}',
    '#editor{box-sizing:border-box;background:#262321;color:inherit;resize:none;border:1px solid #e5c36e;border-radius:6px;padding:8px;width:100%;height:100%}',
    '#note,#editor{white-space:pre-wrap;font:30px/1.37 Georgia,serif;overflow:auto;min-height:0;overflow-wrap:anywhere;',
    '  scrollbar-gutter:stable;padding-right:6px}',
    '#note:empty::before{content:"No note for this slide.";color:#8b8079}',
    '#src{max-height:22dvh;overflow:auto;color:#d6cbbc;font-size:15px;white-space:pre-wrap;border-top:1px dashed #5a534c;padding-top:8px}',
    '#src[hidden]{display:none}',
    '#stale{display:none;background:#a93d1a;padding:8px 12px;border-radius:8px}',
    'body.stale #stale{display:block}',
    '#count{flex:1 1 0;min-width:0;overflow-wrap:anywhere;color:#d6cbbc;font-size:15px}',
    '@media(max-width:400px){footer{gap:6px}footer button{font-size:13px;min-height:32px;padding:6px 8px}#count{font-size:12px}}',
    // A narrow window shows only the next click: the audience screen already shows the current slide.
    '@media (max-width:700px){article{grid-template-columns:1fr;max-width:calc((100dvh - 300px)*var(--ratio))}',
    '  article figure:first-child{display:none}}'
  ].join('\n');
  var FRAME_CSS = 'html,body{margin:0!important;overflow:hidden!important}' +
    'deck-stage{display:block;position:relative;transform-origin:0 0}' +
    'deck-stage>section{position:absolute!important;inset:0!important;width:100%!important;height:100%!important;' +
    'opacity:1!important;visibility:visible!important;transform:none!important}' +
    '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent}';
  var LIVE_SEL = 'canvas,video,audio,iframe,object,embed';

  function pe(doc, tag, props, kids) {
    var n = doc.createElement(tag);
    Object.keys(props || {}).forEach(function (k) {
      if (k === 'text') n.textContent = props[k]; else n.setAttribute(k, props[k]);
    });
    (kids || []).forEach(function (c) { n.appendChild(c); });
    return n;
  }
  function presenterStage() {
    var st = document.querySelector('deck-stage');
    return st && typeof st.peek === 'function' && typeof window.deckSlideNumbers === 'function' ? st : null;
  }

  // New tabs can inherit a copy of their opener’s sessionStorage. Only a
  // reload may reclaim a stale popup, so two tabs never drive the same one.
  function presenterTarget() {
    var token = crypto.getRandomValues(new Uint32Array(4)).join('-');
    var meta = document.querySelector('meta[name="deck-file"]');
    var key = 'dcx-presenter-' + ((meta && meta.content) || location.pathname);
    try {
      var nav = performance.getEntriesByType('navigation')[0];
      if (nav && nav.type === 'reload') token = sessionStorage.getItem(key) || token;
      sessionStorage.setItem(key, token);
    } catch (e) {}  // The deck can still open a fresh window without storage.
    return key + '-' + token;
  }
  // Install only when the review layer and a compatible stage are both present.
  // The mini toolbar is inside the stage, separate from the review bar.
  var notesToggle, popupWarning;
  function mountNotesToggle() {
    var st = presenterStage();
    var overlay = st && st.shadowRoot && st.shadowRoot.querySelector('.overlay');
    if (!overlay || notesToggle) return;
    var btn = notesToggle = pe(document, 'button', {
      type: 'button', 'class': 'btn presenter-toggle', 'aria-label': 'Detach notes',
      title: 'Detach notes', 'aria-pressed': 'false'
    });
    btn.innerHTML = svg('detach');
    popupWarning = pe(document, 'span', { 'class': 'popup-warning', role: 'status' });
    overlay.append(pe(document, 'span', { 'class': 'divider' }), btn, popupWarning);
    st.shadowRoot.appendChild(pe(document, 'style', { text:
      '.presenter-toggle{cursor:pointer}.presenter-toggle svg{width:17px;height:17px;fill:none;' +
      'stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}' +
      '.presenter-toggle[aria-pressed=true]{color:#191714;background:#e5c36e}' +
      '.overlay:has(.presenter-toggle:focus-visible),.overlay:has(.popup-warning:not(:empty))' +
      '{opacity:1;pointer-events:auto;filter:none;transform:translateX(-50%)}' +
      '.presenter-toggle:focus-visible{outline:2px solid #e5c36e;outline-offset:2px}' +
      '.popup-warning:empty{display:none}.popup-warning{position:absolute;bottom:calc(100% + 6px);' +
      'right:0;background:#181615;color:white;border-radius:8px;padding:8px 12px;width:220px}'
    }));
    btn.addEventListener('keydown', function (e) {
      if (e.key === ' ' || e.key === 'Spacebar') e.stopPropagation();
    });
    btn.onclick = function () {
      popupWarning.textContent = '';
      if (detached && !detached.win.closed) closePresenter();
      else openPresenter();
    };
  }
  function closePresenter() {
    if (!detached) return;
    var d = detached;
    d.remember();
    d.win.close();
    if (detached === d) releasePresenter();
  }

  // Use CSS pixels in the virtual desktop. A display left of the slides has
  // a negative origin. Keep only the window rectangle, never display labels.
  var WINDOW_KEY = 'deck-presenter-window';
  function savedWindow() {
    try {
      var box = JSON.parse(localStorage.getItem(WINDOW_KEY));
      if (box && [box.x, box.y, box.w, box.h].every(Number.isFinite) && box.w > 0 && box.h > 0) return box;
    } catch (e) {}
    return null;
  }
  function area(screen) {
    return { x: screen.availLeft || 0, y: screen.availTop || 0, w: screen.availWidth, h: screen.availHeight };
  }
  function fits(a, b) {
    return b && b.x >= a.x && b.y >= a.y && b.x + b.w <= a.x + a.w && b.y + b.h <= a.y + a.h;
  }
  function placement(details, saved) {
    var others = details && details.screens.filter(function (s) {
      return s !== details.currentScreen;
    }).map(area);
    var choices = others && others.length ? others : [area(window.screen)];
    var match = choices.find(function (a) { return fits(a, saved); });
    var target = match || choices[0];
    var w = Math.min(saved ? saved.w : 1060, target.w);
    var h = Math.min(saved ? saved.h : 770, target.h);
    return { x: match ? saved.x : target.x + Math.round((target.w - w) / 2),
      y: match ? saved.y : target.y + Math.round((target.h - h) / 2),
      w: w, h: h, other: others && others.length ? target : null };
  }
  function windowBox(win) {
    return { x: win.screenX, y: win.screenY, w: win.outerWidth, h: win.outerHeight };
  }
  function positionPresenter(d, details, saved, extended) {
    var win = d.win, doc = d.doc;
    var ready = false, last = '';
    d.remember = function () {
      if (!ready) return;
      try {
        var box = windowBox(win);
        if (!box.w || !box.h) return;
        var value = JSON.stringify(box);
        if (value !== last) { localStorage.setItem(WINDOW_KEY, value); last = value; }
      } catch (e) {}
    };
    // Moving a window fires no standard event. Sample while it is open and
    // take a final reading on close, even when the popup closes itself.
    d.watch = window.setInterval(function () {
      if (win.closed) { if (detached === d) releasePresenter(); }
      else d.remember();
    }, 600);
    function reveal() {
      ready = true;
      doc.body.classList.remove('placing');
      doc.querySelector('#placement').remove();
      d.remember();
    }
    function place(screens) {
      if (d.closed || win.closed || ready) return;
      if (extended && !screens) { manual(); return; }
      var box = placement(screens, saved);
      try {
        win.moveTo(box.x, box.y);
        win.resizeTo(box.w, box.h);
      } catch (e) {}   // Some browsers open a tab or ignore placement.
      if (!extended) { reveal(); return; }
      // A move can be asynchronous. Chrome may clamp the first resize to
      // the old display, so repeat it once on arrival before showing notes.
      var attempts = 0, resized = false;
      function check() {
        if (d.closed || win.closed || ready) return;
        var actual = windowBox(win);
        if (box.other && fits(box.other, actual)) {
          if (!resized && (actual.w !== box.w || actual.h !== box.h)) {
            resized = true;
            try { win.resizeTo(box.w, box.h); win.moveTo(box.x, box.y); } catch (e) {}
          } else { reveal(); return; }
        }
        if (box.other && ++attempts < 12) { win.setTimeout(check, 60); return; }
        manual();
      }
      win.setTimeout(check, 60);
    }
    function manual() {
      if (d.closed || win.closed || ready || doc.querySelector('#placement button')) return;
      var panel = doc.querySelector('#placement');
      panel.textContent = 'Move this window to your notes display.';
      var show = pe(doc, 'button', { type: 'button', text: 'Show notes here' });
      show.onclick = reveal;
      panel.appendChild(show);
    }
    if (details) {
      details.then(place, manual);
      // A permission prompt can remain open behind the new window.
      win.setTimeout(manual, 3500);
    } else place(null);
  }

  // ScreenDetails is live. Reuse it to start subsequent popups on the
  // private display, even when the slides have moved since the last click.
  var displayLayout;
  var presenterName, openingFullscreenPopup = 0;
  function openPresenter() {
    var st = presenterStage();
    if (!st) return say('Update deck-stage.js in this deck to detach the notes');
    if (detached && !detached.win.closed) { detached.win.focus(); return; }
    if (detached) releasePresenter();
    if (!presenterName) presenterName = presenterTarget();
    var saved = savedWindow(), extended = window.screen.isExtended === true;
    var unknown = typeof window.screen.isExtended !== 'boolean';
    // Open synchronously on the click, even if permission takes a while.
    var details = null;
    if (extended && window.getScreenDetails) {
      try {
        details = window.getScreenDetails().then(function (layout) {
          displayLayout = layout;
          return layout;
        }, function () { displayLayout = null; return null; });
      } catch (e) { displayLayout = null; }
    }
    var box = placement(extended && displayLayout, saved);
    // Some browsers exit native fullscreen just after a popup opens. Keep
    // Present active across that transition so the dock never flashes up.
    if (performing && document.fullscreenElement) {
      clearTimeout(openingFullscreenPopup);
      openingFullscreenPopup = window.setTimeout(function () { openingFullscreenPopup = 0; }, 350);
    }
    var win = window.open('', presenterName, 'popup,left=' + box.x + ',top=' + box.y +
      ',width=' + box.w + ',height=' + box.h);
    if (!win || win.closed) {
      clearTimeout(openingFullscreenPopup); openingFullscreenPopup = 0;
      var msg = 'Pop-up blocked. Allow pop-ups for this page, then try again.';
      if (performing && popupWarning) {
        popupWarning.textContent = msg;
        window.setTimeout(function () { popupWarning.textContent = ''; }, 4000);
      } else say(msg);
      return;
    }
    detached = buildPresenter(win, st);
    positionPresenter(detached, details, saved, extended || (unknown && performing));
    if (notesToggle) notesToggle.setAttribute('aria-pressed', 'true');
    paintTray();
    win.focus();
  }

  function buildPresenter(win, st) {
    var doc = win.document;
    doc.open(); doc.close();   // a fresh page, so a reconnect never keeps a dead page's listeners
    doc.documentElement.lang = document.documentElement.lang || 'en';
    doc.title = 'Presenter notes · ' + document.title;
    doc.head.appendChild(pe(doc, 'style', { text: PRES_CSS }));
    var B = function (id, text, extra) { return pe(doc, 'button', Object.assign({ id: id, type: 'button', text: text }, extra || {})); };
    var size = pe(doc, 'input', { id: 'size', type: 'number', min: '60', max: '250', step: '10', 'aria-label': 'Note size, percent' });
    doc.body.classList.add('placing');
    doc.body.appendChild(pe(doc, 'div', { id: 'placement', text: 'Finding your notes display…' }));
    var mkFrame = function (title) {
      var f = pe(doc, 'iframe', { title: title, sandbox: 'allow-same-origin', tabindex: '-1', 'aria-hidden': 'true' });
      return f;
    };
    var f1 = mkFrame('On screen now'), f2 = mkFrame('After the next click');
    var none = pe(doc, 'div', { 'class': 'none', hidden: '', text: 'End of presentation' });
    var lab1 = pe(doc, 'figcaption', { text: 'On screen' }), lab2 = pe(doc, 'figcaption', { text: 'Next click' });
    var w1 = pe(doc, 'p', { 'class': 'warn' }), w2 = pe(doc, 'p', { 'class': 'warn' });
    doc.body.append(
      pe(doc, 'header', {}, [
        pe(doc, 'h1', { id: 'title' }), pe(doc, 'span', { 'class': 'pos', id: 'pos', 'aria-live': 'polite' }),
        pe(doc, 'div', { 'class': 'tools', role: 'group', 'aria-label': 'Note controls' }, [
          B('less', 'A−', { 'aria-label': 'Smaller notes' }), size, B('more', 'A+', { 'aria-label': 'Larger notes' }),
          B('reset', 'Reset', { 'aria-label': 'Reset note size to 100 percent' }),
          B('srcs', 'Sources', { 'aria-pressed': 'false' }),
          B('edit', 'Edit', { 'aria-pressed': 'false', 'aria-controls': 'editor' })
        ])
      ]),
      pe(doc, 'article', {}, [
        pe(doc, 'figure', {}, [lab1, pe(doc, 'div', { 'class': 'fr' }, [f1]), w1]),
        pe(doc, 'figure', {}, [lab2, pe(doc, 'div', { 'class': 'fr' }, [f2, none]), w2])
      ]),
      pe(doc, 'div', { id: 'note', tabindex: '0', role: 'region', 'aria-label': 'Speaker notes' }),
      pe(doc, 'textarea', { id: 'editor', hidden: '', 'aria-label': 'Edit speaker notes. Changes save automatically. Escape to finish.' }),
      pe(doc, 'div', { id: 'src', hidden: '', role: 'region', 'aria-label': 'Sources, not spoken' }),
      pe(doc, 'footer', {}, [
        pe(doc, 'span', { id: 'stale', role: 'alert', text: 'Connection to the deck lost. Reload the deck, then press Detach there.' }),
        pe(doc, 'span', { id: 'count' }),
        B('prev', '← Back', { 'aria-keyshortcuts': 'ArrowLeft PageUp' }),
        B('next', 'Next →', { 'aria-keyshortcuts': 'ArrowRight PageDown Space' })
      ])
    );
    var q = function (s) { return doc.querySelector(s); };
    // Each preview is its own inert document: no scripts, no shared ids.
    var frames = [f1, f2].map(function (f) {
      var fd = f.contentDocument;
      fd.open(); fd.close();
      fd.head.appendChild(pe(fd, 'base', { href: document.baseURI }));
      Array.prototype.forEach.call(document.head.querySelectorAll('style,link[rel~="stylesheet"]'), function (n) {
        fd.head.appendChild(fd.importNode(n, true));
      });
      fd.head.appendChild(pe(fd, 'style', { text: FRAME_CSS }));
      fd.documentElement.setAttribute('data-presenter-preview', '');
      fd.body.appendChild(fd.createElement('deck-stage'));
      return f;
    });

    var d = { win: win, doc: doc, noteId: null, pending: false, closed: false };
    function fit() {
      doc.body.style.setProperty('--ratio', st.designWidth / st.designHeight);
      frames.forEach(function (f) {
        var pane = f.contentDocument.body.firstChild;
        pane.style.width = st.designWidth + 'px';
        pane.style.height = st.designHeight + 'px';
        var scale = Math.min(f.clientWidth / st.designWidth, f.clientHeight / st.designHeight);
        pane.style.transform = 'scale(' + scale + ')';
      });
    }
    // Paint a copy of a slide, settled: no scripts, no media, no motion.
    function preview(frame, warnEl, src, built) {
      var fd = frame.contentDocument, pane = fd.body.firstChild;
      fd.documentElement.className = document.documentElement.className;
      fd.body.className = document.body.className.replace(/\bdcx-[\w-]+/g, '').trim();
      warnEl.textContent = '';
      if (!src) { pane.replaceChildren(); return; }
      var clone = pane.ownerDocument.importNode(src, true);
      var live = clone.querySelectorAll(LIVE_SEL).length > 0;
      Array.prototype.forEach.call(clone.querySelectorAll('script,noscript'), function (n) { n.remove(); });
      Array.prototype.forEach.call(clone.querySelectorAll('video,audio,iframe,object,embed'), function (n) {
        ['src', 'srcdoc', 'data', 'autoplay'].forEach(function (a) { n.removeAttribute(a); });
        n.innerHTML = '';
      });
      ['data-hidden', 'data-deck-pass', 'data-deck-skip'].forEach(function (a) { clone.removeAttribute(a); });
      clone.classList.remove('mx-out', 'mx-clear');
      clone.setAttribute('data-deck-active', '');
      var from = src.querySelectorAll('[data-build]'), to = clone.querySelectorAll('[data-build]');
      Array.prototype.forEach.call(to, function (el, i) {
        if (built(from[i])) el.setAttribute('data-built', ''); else el.removeAttribute('data-built');
      });
      pane.replaceChildren(clone);
      if (live) warnEl.textContent = 'Live content (video, canvas, embeds) is not shown in this preview.';
    }

    var editor = q('#editor'), edit = q('#edit'), reader = q('#note');
    function setEditing(active) {
      var scroll = active ? reader.scrollTop : editor.scrollTop;
      if (active) editor.value = noteFor(currentSlide().index);
      reader.hidden = active;
      editor.hidden = !active;
      edit.textContent = active ? 'Done' : 'Edit';
      edit.setAttribute('aria-pressed', String(active));
      var target = active ? editor : reader;
      target.focus({ preventScroll: true });
      target.scrollTop = scroll;
    }
    edit.onclick = function () { setEditing(editor.hidden); };
    editor.oninput = function () {
      var cur = currentSlide();
      // A slide change may arrive before the queued preview redraw.
      if (editor.hidden || idOf(cur.node) !== d.noteId) return;
      writeNote(cur.index, editor.value);
      reader.textContent = editor.value;
      saveReview();   // Typing leaves the preview frames intact.
    };
    function draw() {
      d.pending = false;
      if (d.closed) return;
      if (win.closed) return releasePresenter();
      var cur = currentSlide(), node = cur.node;
      if (!node) return;
      var all = slides(), count = window.deckSlideNumbers(all);
      var at = count.numbers[cur.index - 1];
      var steps = Array.prototype.slice.call(node.querySelectorAll('[data-build]'));
      var groups = function (list) {
        var seen = {}, n = 0;
        list.forEach(function (el) {
          var k = el.getAttribute('data-build');
          if (k) { if (!seen[k]) { seen[k] = 1; n++; } } else n++;
        });
        return n;
      };
      var shown = steps.filter(function (el) { return el.hasAttribute('data-built'); });
      q('#title').textContent = labelOf(node) || 'Slide ' + cur.index;
      q('#pos').textContent = 'Slide ' + (at || '–') + ' of ' + count.total +
        (at && at !== cur.index ? ' · source slide ' + cur.index : '');
      q('#count').textContent = steps.length ? 'Reveals ' + groups(shown) + ' of ' + groups(steps) : 'No reveals on this slide';
      // Scroll position survives a reveal and resets on a different slide.
      var id = idOf(node), note = noteFor(cur.index), noteEl = q('#note');
      if (d.noteId !== id) {
        if (!editor.hidden) setEditing(false);
        d.noteId = id;
        noteEl.scrollTop = 0;
      }
      if (noteEl.textContent !== note) noteEl.textContent = note;
      var src = sourcesFor(cur.node), srcEl = q('#src');
      srcEl.textContent = src ? 'Sources · not spoken\n' + src : 'No sources for this slide.';
      srcEl.hidden = !pref.src;
      q('#srcs').setAttribute('aria-pressed', pref.src ? 'true' : 'false');
      editor.style.fontSize = noteEl.style.fontSize = (30 * pref.size / 100) + 'px';
      size.value = pref.size;
      q('#less').disabled = pref.size <= 60;
      q('#more').disabled = pref.size >= 250;
      var nx = st.peek(1), pv = st.peek(-1);
      q('#prev').disabled = pv.kind === 'none';
      q('#next').disabled = nx.kind === 'none';
      preview(frames[0], w1, node, function (el) { return el.hasAttribute('data-built'); });
      if (nx.kind === 'reveal') {
        lab2.textContent = 'Next click · reveals more on this slide';
        preview(frames[1], w2, node, function (el) { return el.hasAttribute('data-built') || nx.els.indexOf(el) > -1; });
      } else if (nx.kind === 'slide') {
        var pos = count.numbers[nx.index];
        lab2.textContent = pos === at ? 'Next click · next state of this slide' : 'Next click · new slide ' + pos;
        preview(frames[1], w2, nx.slide, function () { return false; });
      } else {
        lab2.textContent = 'Next click';
        preview(frames[1], w2, null);
      }
      none.hidden = nx.kind !== 'none';
      fit();
    }
    function sync() {
      if (d.pending || d.closed) return;
      d.pending = true;
      win.setTimeout(draw, 0);   // the presenter window's own timer: it keeps running while the deck is on another display
    }
    d.sync = sync;

    var obs = new MutationObserver(sync);
    obs.observe(st, { subtree: true, childList: false, attributes: true,
      attributeFilter: ['data-built', 'data-deck-pass', 'data-deck-skip', 'data-deck-active', 'data-hidden', 'data-state-group'] });
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    obs.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    var order = new MutationObserver(sync);
    order.observe(st, { childList: true, attributes: true, attributeFilter: ['width', 'height'] });
    st.addEventListener('slidechange', sync);
    win.addEventListener('resize', function () { if (!d.closed) fit(); });

    var zoom = function (n) { pref.size = Math.max(60, Math.min(250, Math.round(+n) || 100)); savePref(); sync(); };
    q('#more').onclick = function () { zoom(pref.size + 10); };
    q('#less').onclick = function () { zoom(pref.size - 10); };
    size.onchange = function () { zoom(size.value); };
    q('#reset').onclick = function () { zoom(100); };
    q('#srcs').onclick = function () { pref.src = !pref.src; savePref(); sync(); };
    q('#next').onclick = function () { st.next(); };
    q('#prev').onclick = function () { st.prev(); };
    // The stage's own key mapping, so both windows agree. Typing, selecting,
    // system shortcuts and Escape stay local: Escape never reaches the stage.
    win.addEventListener('keydown', function (e) {
      if (d.closed) return;
      if (!editor.hidden && (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey)))) {
        e.preventDefault(); setEditing(false); return;
      }
      if (e.key === 'Escape') return;
      var t = e.target;
      if (t && t.closest && t.closest('input,select,textarea,[contenteditable]')) return;
      if ((e.key === ' ' || e.key === 'Spacebar') && t && t.closest && t.closest('button')) return;   // the button's own click acts once
      if (!win.getSelection().isCollapsed && /^Arrow(Left|Right)$/.test(e.key)) return;
      if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') lastDir = 1;
      if (e.key === 'ArrowLeft' || e.key === 'PageUp') lastDir = -1;
      st.key(e);
    });

    d.hide = function () { if (detached === d) releasePresenter(); };
    d.mainHide = function () {
      // The deck is going away: leave the window up, but make it say so and stop obeying.
      try {
        doc.body.classList.add('stale');
        Array.prototype.forEach.call(doc.querySelectorAll('button,input,textarea'), function (n) { n.disabled = true; });
      } catch (e) {}
      releasePresenter();
    };
    d.stop = function () {
      window.clearInterval(d.watch);
      d.remember();
      obs.disconnect(); order.disconnect();
      st.removeEventListener('slidechange', sync);
      window.removeEventListener('pagehide', d.mainHide);
      try { win.removeEventListener('pagehide', d.hide); } catch (e) {}
    };
    win.addEventListener('pagehide', d.hide);
    window.addEventListener('pagehide', d.mainHide);
    draw();
    return d;
  }

  function releasePresenter() {
    var d = detached;
    if (!d) return;
    detached = null; d.closed = true;
    if (notesToggle) notesToggle.setAttribute('aria-pressed', 'false');
    d.stop();
    paintTray();   // the docked tray returns; while presenting the performance rule keeps it off the shared screen
  }
  function presenterSync() { if (detached) detached.sync(); }

  /* ── hidden slides and performance mode ──────────────────────────────────
     A hidden slide is dimmed here and skipped when presenting. The state lives
     in localStorage and rides back in the payload, so the generator can be told
     to mark it hidden permanently rather than it living only in one browser. */
  // The generator's marking is the default, not the verdict. state.hidden[id] is
  // a tri-state override: true hides, false shows, absent means "whatever the
  // deck says". Without that a source-hidden slide could never be shown again,
  // which is what shipped and was wrong.
  function srcHidden(sec) { return !!sec && sec.hasAttribute('data-hidden-src'); }
  // Keyed by slide id, never position, so a reorder carries the flag with the slide.
  function effHidden(sec) {
    var o = sec ? state.hidden[idOf(sec)] : undefined;
    return o === undefined ? srcHidden(sec) : !!o;
  }

  function applyHidden() {
    slides().forEach(function (sec, i) {
      if (effHidden(sec)) sec.setAttribute('data-hidden', '');
      else sec.removeAttribute('data-hidden');
      // While presenting, the deck runtime steps straight past a hidden slide.
      if (performing && sec.hasAttribute('data-hidden')) sec.setAttribute('data-deck-pass', '');
      else sec.removeAttribute('data-deck-pass');
    });
    var cur = currentSlide();
    var hb = bar.querySelector('[data-a="hide"]');
    if (hb) {
      var hOn = !!cur.node && cur.node.hasAttribute('data-hidden');
      hb.classList.toggle('on', hOn);
      hb.setAttribute('aria-pressed', hOn ? 'true' : 'false');
      hb.title = hOn
        ? 'Slide ' + cur.index + ' is hidden. Click to show it again.'
        : 'Hide slide ' + cur.index + ' from performance mode';
      hb.setAttribute('aria-label', hb.title);
    }
    // Which slide the state controls above are acting on, said beside them.
    var posEl = bar.querySelector('.pos');
    if (posEl) posEl.textContent = cur.index + ' / ' + slides().length;
    badge.style.display = (cur.node && cur.node.hasAttribute('data-hidden') && !performing)
      ? 'block' : 'none';
    // Presenting and hiding both change what the slide numbers count.
    if (window.deckRenumber) window.deckRenumber();
  }

  var performing = false, lastDir = 1;

  function goToStage(i) {
    var stage = document.querySelector('deck-stage');
    if (stage && typeof stage.goTo === 'function') stage.goTo(i);
  }

  // Skip a hidden slide while presenting: the nearest visible slide in the
  // direction we were going, else the nearest one behind. Stepping back one at
  // the end of the deck used to land on a hidden first or last slide.
  function skipHidden() {
    if (!performing) return;
    var all = slides(), from = currentSlide().index - 1;
    if (!all[from] || !all[from].hasAttribute('data-hidden')) return;
    [lastDir, -lastDir].some(function (d) {
      for (var i = from + d; i >= 0 && i < all.length; i += d) {
        if (!all[i].hasAttribute('data-hidden')) { goToStage(i); return true; }
      }
      return false;
    });
  }

  function setPerforming(on) {
    clearTimeout(openingFullscreenPopup); openingFullscreenPopup = 0;
    performing = on;
    paint();   // CSS highlights live outside the review controls hidden below.
    document.body.classList.toggle('dcx-performing', on);
    if (on) {
      closePop();
      closeOv();
      panel.style.display = 'none';
      if (document.documentElement.requestFullscreen) {
        document.documentElement.requestFullscreen().catch(function () {});
      }
      skipHidden();
    } else if (document.fullscreenElement && document.exitFullscreen) {
      document.exitFullscreen().catch(function () {});
    }
    applyHidden();
    layoutTray();
    presenterSync();
  }

  document.addEventListener('keydown', function (e) {
    // An editor owns its own keys. Escape inside a comment must close the
    // comment, not drop the presenter out of full screen.
    if (e.target && e.target.closest &&
        e.target.closest('.dcx-pop,.dcx-tray,.dcx-ov')) return;
    if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') lastDir = 1;
    if (e.key === 'ArrowLeft' || e.key === 'PageUp') lastDir = -1;
    if (e.key === 'Escape' && performing) { e.stopPropagation(); setPerforming(false); }
    if (performing || ovOpen()) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    var t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || ''))) return;
    // Star the slide you are on, from that slide. The bar button says the same
    // thing with the mouse, and carries this key on its label.
    if (e.key === 's' || e.key === 'S') {
      e.preventDefault(); e.stopPropagation();
      return toggleStar(currentSlide().index);
    }
    // The overview sits before slide 1, so going left off the front opens it.
    if ((e.key === 'ArrowLeft' || e.key === 'PageUp') && currentSlide().index === 1) {
      e.preventDefault(); e.stopPropagation();
      return openOv();
    }
  }, true);
  document.addEventListener('fullscreenchange', function () {
    if (!document.fullscreenElement && performing && !openingFullscreenPopup) setPerforming(false);
  });

  function paintTray(keepValue) {
    if (!state.trayOpen || detached) { tray.style.display = 'none'; layoutTray(); presenterSync(); return; }
    tray.style.display = 'flex';
    var cur = currentSlide();
    tray.querySelector('.hdr b').textContent =
      'Slide ' + cur.index + ' \u00b7 ' + (labelOf(cur.node) || '—');
    tray.querySelector('.edited').hidden = editAt(cur.index) === undefined;
    if (!keepValue) tray.querySelector('textarea').value = noteFor(cur.index);
    var src = sourcesFor(cur.node);
    tray.querySelector('.src span').textContent = src || 'None for this slide.';
    tray.querySelector('.src').classList.toggle('none', !src);
    layoutTray();
    presenterSync();
  }

  var badge = el('div', 'dcx dcx-hidden-badge');
  badge.textContent = 'HIDDEN';
  badge.style.display = 'none';
  document.body.appendChild(badge);

  var toast = el('div', 'dcx dcx-toast');
  document.body.appendChild(toast);

  function say(m) {
    toast.textContent = m; toast.classList.add('show');
    clearTimeout(say._h); say._h = setTimeout(function () { toast.classList.remove('show'); }, 1700);
  }

  /* ── which slide are we on ──────────────────────────────────────────── */
  function slides() {
    return Array.prototype.slice.call(document.querySelectorAll('deck-stage > section'));
  }
  function currentSlide() {
    // deck-stage stacks every slide in one box and switches opacity, so
    // geometry cannot say which is showing. It marks the live one instead.
    var all = slides();
    var live = document.querySelector('deck-stage > section[data-deck-active]');
    if (live) return { index: all.indexOf(live) + 1, node: live };
    var stage = document.querySelector('deck-stage');
    var i = stage && typeof stage.index === 'number' ? stage.index : 0;
    return { index: i + 1, node: all[i] || all[0] };
  }
  function labelOf(node) {
    return ((node && node.dataset.screenLabel) || '').replace(/^\d+\s+/, '');
  }
  /* A slide's IDENTITY, in order of trust: the id its generator minted, then its
     label. An id is an address and never changes; a label is a heading and gets
     rewritten, which is how a comment about "The stamp" orphaned when that slide
     was renamed "Confabulation stamp". A deck that emits data-slide-id keeps its
     comments across renames; one that does not still re-anchors by label. */
  function idOf(node) {
    return (node && node.dataset.slideId) || labelOf(node) || '';
  }
  /* The MINTED id only, with no label fallback. idOf() falls back to the label
     so an unminted deck can still re-anchor, but the payload must not: it tells
     the agent that slideId is an address it can search the generator for, and a
     heading dressed as an address sends it to the wrong slide. A deck that mints
     nothing carries no slideId at all, and the instruction says to fall back to
     the number and the label. */
  function mintedId(node) { return (node && node.dataset.slideId) || undefined; }
  function deckMintsIds() {
    return slides().some(function (s) { return !!s.dataset.slideId; });
  }
  function slideNode(n) { return slides()[n - 1] || null; }

  /* ── anchoring: find a quote inside a slide, without touching the DOM ── */
  function textNodes(root) {
    var w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: function (n) {
        if (!n.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
        var p = n.parentElement;
        if (!p || p.closest('.dcx')) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    var out = [], n;
    while ((n = w.nextNode())) out.push(n);
    return out;
  }

  // Flatten the slide to one whitespace-normalised string with an index map
  // back into the text nodes, so a quote spanning several elements still
  // resolves to a single Range.
  function flatten(root) {
    var nodes = textNodes(root), s = '', map = [];
    nodes.forEach(function (n) {
      var v = n.nodeValue;
      for (var i = 0; i < v.length; i++) {
        var ch = /\s/.test(v[i]) ? ' ' : v[i];
        if (ch === ' ' && s.slice(-1) === ' ') continue;
        s += ch; map.push({ node: n, offset: i });
      }
    });
    return { text: s, map: map };
  }

  function findRange(root, quote, nth) {
    if (!root || !quote) return null;
    var f = flatten(root), q = norm(quote);
    var from = 0, at = -1, seen = 0;
    while ((at = f.text.indexOf(q, from)) !== -1) {
      if (seen === (nth || 0)) break;
      seen++; from = at + 1;
    }
    if (at === -1 || !f.map[at] || !f.map[at + q.length - 1]) return null;
    var a = f.map[at], b = f.map[at + q.length - 1];
    var r = document.createRange();
    r.setStart(a.node, a.offset);
    r.setEnd(b.node, b.offset + 1);
    return r;
  }

  function occurrenceOf(root, range) {
    var f = flatten(root), q = norm(range.toString());
    var probe = document.createRange(), from = 0, at, i = 0;
    while ((at = f.text.indexOf(q, from)) !== -1) {
      var a = f.map[at], b = f.map[at + q.length - 1];
      if (a && b) {
        probe.setStart(a.node, a.offset); probe.setEnd(b.node, b.offset + 1);
        if (probe.compareBoundaryPoints(Range.START_TO_START, range) === 0) return i;
      }
      i++; from = at + 1;
    }
    return 0;
  }

  /* ── painting the highlights ────────────────────────────────────────── */
  var liveRanges = [];   // [{cid, range}] for the slide on screen
  function paint() {
    if (!HL_OK) return;
    liveRanges = [];
    CSS.highlights.delete('deck-comment');
    CSS.highlights.delete('deck-comment-replied');
    if (performing || !state.showMarks) return;
    var cur = currentSlide();
    var hl = new Highlight(), hlr = new Highlight();
    var any = false, anyr = false;
    state.comments.forEach(function (c) {
      if (c.slide !== cur.index || c.target !== 'selection') return;
      if (c.orphan) return;     // its slide is gone; painting it would be a lie
      // Ticked off with no reply: stop drawing attention to it. Ticked off WITH
      // a reply: keep a quiet mark, because the reply is read by clicking it.
      var replied = !isOpen(c) && resolutionFor(c);
      if (!isOpen(c) && !replied) return;
      var r = findRange(cur.node, c.quote, c.nth || 0);
      if (!r) return;
      if (replied) { hlr.add(r); anyr = true; } else { hl.add(r); any = true; }
      liveRanges.push({ cid: c.cid, range: r });
    });
    if (any) CSS.highlights.set('deck-comment', hl);
    if (anyr) CSS.highlights.set('deck-comment-replied', hlr);
  }

  /* ── popover ────────────────────────────────────────────────────────── */
  var pop = null, popReturn = null;
  function closePop() {
    if (!pop) return;
    pop.remove(); pop = null;
    // Focus goes back where it came from, so commenting from an overview tile
    // leaves the keyboard exactly where it was.
    var back = popReturn; popReturn = null;
    if (back) back();
  }

  // Placed after it is in the page, from its real height; the CSS caps that height.
  function fitPop(y) {
    pop.style.top = Math.max(12, Math.min(y, innerHeight - pop.offsetHeight - 12)) + 'px';
  }

  function openPop(x, y, ctx, existing, onClosed) {
    closePop();
    pop = el('div', 'dcx dcx-pop');
    pop.style.left = Math.max(12, Math.min(x, innerWidth - 404)) + 'px';
    pop.innerHTML =
      (ctx.quote ? '<div class="q"></div>' : '') +
      '<textarea placeholder="What should change here, or what do you want to discuss?"></textarea>' +
      '<div class="dcx-row">' +
      (existing ? '<button class="ghost" data-a="del">Delete</button>'
                : (ctx.quote ? '<button class="ghost" data-a="copytext">Copy text</button>' : '')) +
      '<button data-a="cancel">Cancel</button>' +
      '<button class="pri" data-a="save">Save</button></div>' +
      (existing || !ctx.quote ? ''
        : '<p class="hint">Your selection stays live. Copy it, or click the box to comment.</p>');
    popReturn = onClosed || null;
    if (ctx.quote) pop.querySelector('.q').textContent = ctx.quote;
    var ta = pop.querySelector('textarea');
    if (existing) ta.value = existing.comment;
    document.body.appendChild(pop);
    fitPop(y);

    // Never autofocus on a fresh SELECTION: focusing collapses it and kills
    // Cmd-C. An existing comment, or a whole-slide comment, has no selection to
    // protect, and must take the keyboard or Escape lands on whatever opened it.
    if (existing || !ctx.quote) setTimeout(function () { ta.focus(); }, 10);

    // Escape abandons the edit, Cmd+Enter (Ctrl+Enter off a Mac) saves and
    // closes. Registered before the swallowing listener below, on the same
    // node and phase, so it still runs.
    pop.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        e.preventDefault(); e.stopPropagation();
        return closePop();
      }
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault(); e.stopPropagation();
        return commit();
      }
    }, true);

    // deck-stage listens for arrows and space on document — a keystroke meant
    // for the textarea must never move the deck.
    ['keydown', 'keyup', 'keypress'].forEach(function (t) {
      pop.addEventListener(t, function (e) { e.stopPropagation(); }, true);
    });
    pop.addEventListener('mousedown', function (e) { e.stopPropagation(); });

    function commit() {
      var body = ta.value.trim();
      if (!body) return closePop();
      if (existing) { existing.comment = body; existing.at = new Date().toISOString(); }
      else {
        state.comments.push({
          cid: 'c' + Date.now() + Math.floor(Math.random() * 1000),
          slide: ctx.slide, slideLabel: ctx.slideLabel, slideId: ctx.slideId,
          target: ctx.quote ? 'selection' : 'slide',
          quote: ctx.quote || '', nth: ctx.nth || 0,
          comment: body, at: new Date().toISOString()
        });
      }
      touch(); paint(); renderOv(); closePop(); say('Comment saved');
    }

    var armed = false;   // delete needs two clicks
    pop.addEventListener('click', function (e) {
      var btn = e.target.closest('button');
      if (!btn) return;
      var a = btn.dataset.a;
      if (a === 'cancel') return closePop();
      if (a === 'copytext') return copyText(ctx.quote, 'Selected text copied');
      if (a === 'del') {
        if (!armed) {
          armed = true;
          btn.textContent = 'Confirm delete';
          btn.classList.remove('ghost'); btn.classList.add('danger');
          return;
        }
        remove(existing.cid); closePop(); return;
      }
      commit();
    });
  }

  /* An answered comment opens where it lives as a conversation, not as an
     edit box, the same as peakstate-brief. Edit original drops to the old box. */
  function openThread(x, y, c, onClosed) {
    closePop();
    pop = el('div', 'dcx dcx-pop');
    pop.style.left = Math.max(12, Math.min(x, innerWidth - 404)) + 'px';
    pop.innerHTML = (c.quote ? '<div class="q"></div>' : '') + threadHTML(c, resolutionFor(c)) +
      '<div class="dcx-row"><button class="ghost" data-a="editorig">Edit original</button>' +
      '<button data-a="cancel">Close</button></div>';
    if (c.quote) pop.querySelector('.q').textContent = c.quote;
    popReturn = onClosed || null;
    document.body.appendChild(pop);
    wireThread(pop, c, function () { popReturn = null; openThread(x, y, c, onClosed); });
    fitPop(y);
    setTimeout(function () { pop && pop.querySelector('.cthread textarea').focus(); }, 10);
    pop.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePop(); }
    }, true);
    pop.addEventListener('mousedown', function (e) { e.stopPropagation(); });
    pop.addEventListener('click', function (e) {
      var btn = e.target.closest('button'), a = btn && btn.dataset.a;
      if (a === 'cancel') return closePop();
      if (a === 'editorig') {
        popReturn = null;
        openPop(x, y, { quote: c.quote, slide: c.slide, slideLabel: c.slideLabel,
                        slideId: c.slideId, nth: c.nth }, c, onClosed);
      }
    });
  }

  function remove(cid) {
    state.comments = state.comments.filter(function (c) { return c.cid !== cid; });
    if (state.replyDrafts) delete state.replyDrafts[cid];
    touch(); paint(); renderOv(); say('Comment deleted');
  }

  function editComment(c, onClosed, asEdit) {
    var r = null;
    if (c.target === 'selection') {
      var node = slideNode(c.slide);
      if (node) r = findRange(node, c.quote, c.nth || 0);
    }
    var x = innerWidth - 460, y = 90;
    if (r) { var b = r.getBoundingClientRect(); x = b.left; y = b.bottom + 10; }
    if (ovOpen()) { x = Math.max(12, innerWidth / 2 - 196); y = 120; }
    if (resolutionFor(c) && !asEdit) return openThread(x, y, c, onClosed);
    openPop(x, y, { quote: c.quote, slide: c.slide, slideLabel: c.slideLabel,
                    slideId: c.slideId, nth: c.nth },
      c, onClosed);
  }

  /* ── selection → comment ────────────────────────────────────────────── */
  document.addEventListener('mouseup', function (e) {
    if (pop && pop.contains(e.target)) return;
    if (bar.contains(e.target) || panel.contains(e.target)) return;
    setTimeout(function () {
      if (performing) return;
      var sel = window.getSelection();
      if (!sel || sel.isCollapsed || !sel.rangeCount) return;
      var text = norm(String(sel));
      // One character is a legitimate selection on this deck — the letters on
      // the board are single glyphs. isCollapsed already filters stray clicks.
      if (!text) return;
      var cur = currentSlide();
      if (!cur.node.contains(sel.anchorNode)) return;
      var nth = 0;
      try { nth = occurrenceOf(cur.node, sel.getRangeAt(0)); } catch (err) {}
      openPop(e.clientX + 14, e.clientY + 14,
        { quote: text, slide: cur.index, slideLabel: labelOf(cur.node),
        slideId: idOf(cur.node), nth: nth }, null);
    }, 0);
  });

  // Click a painted highlight to edit it. No element exists to click, so hit
  // test the caret position against the ranges we painted.
  document.addEventListener('click', function (e) {
    if (!liveRanges.length) return;
    if (bar.contains(e.target) || panel.contains(e.target) || (pop && pop.contains(e.target))) return;
    var sel = window.getSelection();
    if (sel && !sel.isCollapsed) return;         // a drag-select, not a click
    var caret = document.caretRangeFromPoint
      ? document.caretRangeFromPoint(e.clientX, e.clientY) : null;
    if (!caret) return;
    for (var i = 0; i < liveRanges.length; i++) {
      var r = liveRanges[i].range;
      if (r.comparePoint(caret.startContainer, caret.startOffset) === 0) {
        var c = state.comments.filter(function (x) { return x.cid === liveRanges[i].cid; })[0];
        if (c) { e.preventDefault(); e.stopPropagation(); editComment(c); }
        return;
      }
    }
  }, true);

  // Click anywhere outside closes the popover and the list.
  document.addEventListener('mousedown', function (e) {
    if (pop && !pop.contains(e.target) && !bar.contains(e.target)) closePop();
    if (panel.style.display !== 'none' && !panel.contains(e.target) && !bar.contains(e.target)
        && !(pop && pop.contains(e.target))) {
      panel.style.display = 'none';
    }
  });

  /* ── stars, order and the overview ───────────────────────────────────────
     The overview shows the REAL slides, deep-cloned and scaled, so it cannot
     drift from the deck. Clones stay in the light DOM, where the deck's own
     CSS still reaches them; the only rules they lose are the ones scoped to
     `deck-stage`, and those are copied onto `.dcx-ovstage` on first open.

     Reordering is an INSTRUCTION, never a mutation. state.order is a
     permutation of the slide numbers in this build, and it rides back in the
     payload for the agent to apply to the generator. Nothing in the file moves. */
  function starredList() {
    return identity().filter(function (n) { return !!(state.starred || {})[keyAt(n)]; });
  }
  /* ── order ────────────────────────────────────────────────────────────
     A reorder used to live only in the overview: the grid showed the new order
     and the deck still flowed in the old one, which is a lie the reader has no
     reason to expect. So a reorder now MOVES THE SECTIONS in the light DOM.
     deck-stage indexes its children, so the flow, the thumbnails, presentation
     mode and the page numbers all follow from one move.

     It is still an instruction, not a mutation of the file: the deck is
     generated, so the order rides back in the payload for the generator to
     apply. BUILD_IDS is the order the file was built in, captured once at load
     before anything moves, and it is what `wasSlide` is measured against.
     state.orderIds is the order the reader wants, by slide id, so it survives a
     rebuild and self-clears the moment the generator catches up. */
  var BUILD_IDS = slides().map(idOf);

  function identity() {
    var a = [], n = slides().length;
    for (var i = 1; i <= n; i++) a.push(i);
    return a;
  }
  function domIds() { return slides().map(idOf); }
  // A slide's number in the build the reader reviewed, which is what the
  // payload's `slide` fields mean once the reader has reordered.
  function buildNo(sec) { return BUILD_IDS.indexOf(idOf(sec)) + 1; }
  function orderChanged() {
    var now = domIds();
    return now.length === BUILD_IDS.length &&
           now.some(function (id, i) { return id !== BUILD_IDS[i]; });
  }
  // Presentation order, as build positions: [3,1,2] means the third slide of
  // the file is shown first. This is what the payload reports.
  function orderOrIdentity() {
    return domIds().map(function (id) { return BUILD_IDS.indexOf(id) + 1; });
  }
  function order() { return orderChanged() ? orderOrIdentity() : null; }

  function applyDom(ids) {
    var stage = document.querySelector('deck-stage');
    if (!stage) return;
    var byId = {};
    slides().forEach(function (sec) { byId[idOf(sec)] = sec; });
    ids.forEach(function (id) { if (byId[id]) stage.appendChild(byId[id]); });
    state.orderIds = domIds();
    save();
  }
  // Called once at load: put the deck into the order the reader last set. When
  // the generator has since been updated to match, the two agree and this is a
  // no-op that also clears the stored instruction.
  function applyStoredOrder() {
    var want = state.orderIds;
    if (!Array.isArray(want) || want.length !== BUILD_IDS.length) return;
    var have = {}; BUILD_IDS.forEach(function (id) { have[id] = 1; });
    if (!want.every(function (id) { return have[id]; })) { delete state.orderIds; save(); return; }
    var same = want.every(function (id, i) { return id === BUILD_IDS[i]; });
    if (same) { delete state.orderIds; delete state.order; save(); return; }
    applyDom(want);
  }
  function setOrder(o) {
    // o is a list of CURRENT positions in their new sequence.
    var secs = slides();
    applyDom(o.map(function (n) { return idOf(secs[n - 1]); }));
    if (!orderChanged()) { delete state.orderIds; delete state.order; }
    touch(); renderOv();
  }
  function move(from, to) {
    var o = identity();
    if (from === to || to < 0 || to >= o.length) return false;
    o.splice(to, 0, o.splice(from, 1)[0]);
    setOrder(o);
    return true;
  }
  function toggleStar(n) {
    var k = keyAt(n);
    if (state.starred[k]) delete state.starred[k]; else state.starred[k] = true;
    touch(); renderOv();
    say(state.starred[k] ? 'Slide ' + n + ' starred' : 'Star removed from slide ' + n);
  }
  /* ── states ───────────────────────────────────────────────────────────
     A state is a section carrying data-state-group. States are reviewed as
     separate slides, because a comment about the third frame of a build is
     about that frame. What they share is one job: exactly one of them is the
     PRIMARY, the frame that reaches print and PDF.

     Like visibility, primary is an INSTRUCTION. The generator's marking is the
     default, the reader's choice is an override stored by slide id, and it
     rides back in the payload for the generator to apply. */
  /** Branding on or off, for the whole deck.
   *
   *  One class on <html>, because WHAT counts as branding belongs to the deck's
   *  own stylesheet, not to the review layer. A deck opts in by styling
   *  `.deck-nobrand .brand { display: none }` for whatever it treats as a mark.
   *  Off by nothing: a deck that never wrote that rule simply ignores the
   *  toggle. */
  function applyBrand() {
    document.documentElement.classList.toggle('deck-nobrand', state.showBrand === false);
  }
  function toggleBrand() {
    state.showBrand = state.showBrand === false;
    applyBrand(); save(); paint();
  }

  function groupOf(sec) { return sec && sec.getAttribute('data-state-group'); }
  function groupMembers(g) {
    return slides().map(function (sec, i) { return { sec: sec, n: i + 1 }; })
      .filter(function (x) { return groupOf(x.sec) === g; });
  }
  function srcPrimary(sec) { return !!sec && sec.hasAttribute('data-state-primary'); }
  function effPrimary(sec) {
    var g = groupOf(sec);
    if (!g) return false;
    var chosen = (state.primary || {})[g];
    if (chosen) return idOf(sec) === chosen;
    return srcPrimary(sec);
  }
  function setPrimary(n) {
    var sec = slideNode(n), g = groupOf(sec);
    if (!g) return say('That slide is not part of a build');
    state.primary = state.primary || {};
    // An override that agrees with the deck is discarded, so the state stays readable.
    if (srcPrimary(sec)) delete state.primary[g]; else state.primary[g] = idOf(sec);
    applyPrimary();
    touch(); renderOv();
    say('Slide ' + n + ' is the page that prints');
  }
  /* The runtime decides which state prints from the attribute, so the override
     is written onto the DOM and deck-stage recomputes. A hidden primary falls
     back there, not here, because that rule belongs with the printing. */
  function applyPrimary() {
    slides().forEach(function (sec, i) {
      if (!groupOf(sec)) return;
      if (effPrimary(sec)) sec.setAttribute('data-state-primary', '');
      else sec.removeAttribute('data-state-primary');
    });
    if (window.deckStatePages) window.deckStatePages();
  }

  function toggleHide(n) {
    var sec = slideNode(n);
    var want = !effHidden(sec), id = idOf(sec);
    // Only keep an override that actually differs from the deck's own marking.
    if (want === srcHidden(sec)) delete state.hidden[id]; else state.hidden[id] = want;
    touch(); applyHidden(); renderOv();
    say(want ? 'Slide ' + n + ' hidden' : 'Slide ' + n + ' visible');
  }
  // One slide-level comment per slide, so the affordance is lit or plain and
  // never a count. Selection comments do not light it: they already have the
  // highlights and the count badge.
  function hasSlideComment(n) {
    return state.comments.some(function (c) {
      return c.slide === n && c.target === 'slide' && (isOpen(c) || resolutionFor(c));
    });
  }
  // One slide-level comment per slide: a second call edits the first rather
  // than quietly stacking a duplicate underneath it.
  function slideComment(n, anchor, onClosed) {
    var sec = slideNode(n);
    var already = state.comments.filter(function (c) {
      return c.slide === n && c.target === 'slide';
    })[0];
    if (already) return editComment(already, onClosed);
    var x = innerWidth - 452, y = bar.getBoundingClientRect().bottom + 10;
    if (anchor) {
      var b = anchor.getBoundingClientRect();
      x = Math.min(b.left, innerWidth - 404);
      y = b.bottom + 8;
    }
    openPop(x, y, { quote: '', slide: n, slideLabel: labelOf(sec), slideId: idOf(sec) },
            null, onClosed);
  }

  var ov = el('div', 'dcx dcx-ov');
  ov.setAttribute('role', 'dialog');
  ov.setAttribute('aria-modal', 'true');
  ov.setAttribute('aria-label', 'Slide overview');
  ov.style.display = 'none';
  ov.innerHTML =
    // The keyboard is a reference, not an instruction: it is read once and never
    // again, so it collapses instead of holding the top of every visit.
    '<div class="dcx-ovhdr"><b>Overview</b><span class="count"></span>' +
    '<span class="build"></span>' +
    '<details class="hint"><summary>? Keys</summary>' +
    'Click a slide to jump to it. Drag a slide, or hold Alt and press the ' +
    'left or right arrow, to reorder. With a slide focused: S stars, H hides or shows, ' +
    'C writes the slide comment here, without leaving this page. Tab stays inside this ' +
    'page. Esc goes back to the slide you came from.</details>' +
    '<span class="sp">' +
    '<span data-a="filterstar" role="button" tabindex="0" aria-pressed="false"></span>' +
    '<span data-a="filterhidden" role="button" tabindex="0" aria-pressed="false"></span>' +
    '<span data-a="brand" role="button" tabindex="0" aria-pressed="true"></span>' +
    '<i class="rule"></i>' +
    '<span data-a="resetorder" role="button" tabindex="0">Reset order</span>' +
    '<span data-a="close" role="button" tabindex="0">Close</span></span></div>' +
    '<div class="dcx-ovgrid" role="list"></div>';
  document.body.appendChild(ov);
  var ovGrid = ov.querySelector('.dcx-ovgrid');
  // deck-stage listens for arrows, space and number keys on document. Nothing
  // typed inside the overview may reach it.
  ['keydown', 'keyup', 'keypress'].forEach(function (t) {
    ov.addEventListener(t, function (e) { e.stopPropagation(); }, false);
  });

  function ovOpen() { return ov.style.display !== 'none'; }

  var shimmed = false;
  function shimStageCss() {
    if (shimmed) return;
    shimmed = true;
    var out = [];
    Array.prototype.forEach.call(document.styleSheets, function (sh) {
      var rules;
      try { rules = sh.cssRules; } catch (e) { return; }   // cross-origin sheet
      Array.prototype.forEach.call(rules || [], function (r) {
        if (r.selectorText && r.selectorText.indexOf('deck-stage') !== -1) {
          out.push(r.cssText.replace(/deck-stage/g, '.dcx-ovstage'));
        }
      });
    });
    var s = el('style');
    s.textContent = out.join('\n');
    /* FIRST in head, not last. These rules only stand in for what deck-stage
       scoping used to provide, so they must lose every tie against the deck's
       own sheet. Appended last, `deck-stage > section {background:cream}`
       out-ordered `section.meta {background:charcoal}` at equal specificity and
       every dark slide rendered light in the grid. */
    document.head.insertBefore(s, document.head.firstChild);
  }

  var io = null;
  function materialise(frame) {
    if (frame.dataset.built) return;
    frame.dataset.built = '1';
    var src = slideNode(+frame.dataset.slide);
    if (!src) return;
    var clone = src.cloneNode(true);
    clone.removeAttribute('id');
    clone.removeAttribute('data-deck-active');
    Array.prototype.forEach.call(clone.querySelectorAll('[id]'), function (n) {
      n.removeAttribute('id');   // a duplicate id would break getElementById
    });
    Array.prototype.forEach.call(clone.querySelectorAll('iframe,audio,object,embed'),
      function (n) { n.removeAttribute('src'); n.removeAttribute('srcdoc'); n.innerHTML = ''; });
    Array.prototype.forEach.call(clone.querySelectorAll('img'), function (n) {
      n.loading = 'lazy'; n.decoding = 'async';
    });
    // A custom element inside a slide would run its mount logic once per
    // thumbnail. Keep the children, drop the element.
    Array.prototype.forEach.call(clone.querySelectorAll('*'), function (n) {
      if (n.tagName.indexOf('-') === -1) return;
      var box = el('div');
      box.className = n.className;
      box.setAttribute('style', n.getAttribute('style') || '');
      while (n.firstChild) box.appendChild(n.firstChild);
      n.replaceWith(box);
    });
    var stage = el('div', 'dcx-ovstage');
    stage.appendChild(clone);
    frame.appendChild(stage);
    var w = src.offsetWidth || 1920;
    var s = (frame.clientWidth || 268) / w;
    stage.style.transform = 'scale(' + s + ')';
  }

  function focusTile(n, a) {
    var t = ovGrid.querySelector('.dcx-ovtile[data-slide="' + n + '"]');
    if (!t) return;
    var b = a ? t.querySelector('[data-a="' + a + '"]') : null;
    (b || t).focus();
  }

  // Two filters, both remembered like the rest of the review state. They change
  // what is on screen, not what is sent, so they never make the deck dirty.
  function ovFiltering() { return !!state.ovStarredOnly || !state.ovShowHidden; }
  function ovVisible(n, sec) {
    if (state.ovStarredOnly && !state.starred[keyAt(n)]) return false;
    if (!state.ovShowHidden && effHidden(sec)) return false;
    return true;
  }

  function renderOv() {
    if (!ovOpen()) return;
    shimStageCss();
    // A rebuild must not throw the keyboard back to the top of the grid.
    var af = document.activeElement;
    var keepTile = af && af.closest ? af.closest('.dcx-ovtile') : null;
    var keepSlide = keepTile ? +keepTile.dataset.slide : 0;
    var keepBtn = (af && af.closest && af.closest('.dcx-ovtop button'))
      ? af.dataset.a : '';
    var ob = ov.querySelector('[data-a="brand"]');
    if (ob) {
      var brandOn = state.showBrand !== false;
      ob.textContent = 'Show branding';
      ob.setAttribute('aria-pressed', brandOn ? 'true' : 'false');
      ob.setAttribute('aria-label', ob.textContent);
      ob.title = brandOn ? 'Branding shows on every slide. Click to hide it.'
                         : 'Branding is hidden. Click to show it.';
    }
    var fs = ov.querySelector('[data-a="filterstar"]');
    fs.textContent = 'Show starred only';
    fs.setAttribute('aria-pressed', state.ovStarredOnly ? 'true' : 'false');
    fs.setAttribute('aria-label', fs.textContent);
    fs.title = state.ovStarredOnly ? 'Showing starred slides only. Click to show them all.'
                                   : 'Show only the slides you starred';
    var fh = ov.querySelector('[data-a="filterhidden"]');
    // Every toggle here reads as the thing it does when it is on, and its
    // pressed state says whether it is. Three controls, one grammar.
    fh.textContent = 'Show hidden slides';
    fh.setAttribute('aria-pressed', state.ovShowHidden ? 'true' : 'false');
    fh.setAttribute('aria-label', fh.textContent);
    fh.title = state.ovShowHidden ? 'Leave the hidden slides out of this page'
                                  : 'Hidden slides are left out. Click to show them.';
    var first = slideNode(1);
    var ar = first ? (first.offsetWidth || 1920) / (first.offsetHeight || 1080) : 16 / 9;
    if (io) io.disconnect();
    io = ('IntersectionObserver' in window) ? new IntersectionObserver(function (es) {
      es.forEach(function (e) {
        if (e.isIntersecting) { materialise(e.target); io.unobserve(e.target); }
      });
    }, { root: ov, rootMargin: '700px 0px' }) : null;
    ovGrid.innerHTML = '';
    var full = identity(), shown = 0;
    full.forEach(function (n, pos) {
      var sec = slideNode(n);
      // A filter must never take away the slide the reader is acting on, so the
      // focused one stays, flagged, rather than vanishing under his hands.
      var pass = ovVisible(n, sec);
      if (!pass && n !== keepSlide && n !== ovOrigin) return;
      shown++;
      var st = !!state.starred[keyAt(n)];
      var hd = effHidden(sec);
      var moved = idOf(sec) !== BUILD_IDS[n - 1];
      var cm = state.comments.filter(function (c) { return c.slide === n && isOpen(c); }).length;
      var sc = hasSlideComment(n);
      // The slide comment IS the only comment: one flag, not two saying the same.
      var only = sc && cm === 1;
      var t = el('div', 'dcx-ovtile' + (st ? ' starred' : '') + (hd ? ' ishidden' : '') +
        (pass ? '' : ' filtered'));
      t.tabIndex = 0;
      // Reorder works on the whole deck's positions, so it is off while a
      // filter is hiding part of it rather than moving a slide somewhere unseen.
      t.draggable = !ovFiltering();
      t.dataset.slide = n;
      t.dataset.pos = pos;
      t.setAttribute('role', 'listitem');
      t.setAttribute('aria-label',
        'Position ' + (pos + 1) + ' of ' + slides().length + ', slide ' + n + ', ' +
        (labelOf(sec) || 'untitled') + (st ? ', starred' : '') + (hd ? ', hidden' : '') +
        (moved ? ', moved from position ' + n : '') +
        (pass ? '' : ', kept on screen against the filter') +
        (sc ? ', has a slide comment' : '') +
        (cm ? ', ' + cm + ' open comment' + (cm === 1 ? '' : 's') : ''));
      t.innerHTML =
        '<div class="dcx-ovtop"><span class="pos">' + (pos + 1) +
          (moved ? ' <em>was ' + (BUILD_IDS.indexOf(idOf(sec)) + 1) + '</em>' : '') + '</span><span class="btns">' +
        '<button type="button" data-a="star" aria-pressed="' + st + '" ' +
          'aria-label="Star slide ' + n + '" title="Star this slide (S)">' +
          svg(st ? 'starOn' : 'starOff') + '</button>' +
        '<button type="button" data-a="hide" aria-pressed="' + hd + '" ' +
          'aria-label="Hide or show slide ' + n + '" title="Hide or show this slide (H)">' +
          svg('hidden') + '</button>' +
        '<button type="button" data-a="cmt" aria-label="' +
          (sc ? 'Slide ' + n + ' has a slide comment. Read or edit it'
              : 'Write the slide comment for slide ' + n) + '" ' +
          'title="' + (sc ? 'Slide ' + n + ' has a slide comment (C)'
                          : 'Slide comment (C)') + '">' + svg('comment') +
          (sc || cm ? '<i>' + (sc ? '\u25CF' : '') + (only ? '' : cm) + '</i>' : '') + '</button>' +
        (groupOf(sec) ? '<button type="button" data-a="primary" aria-pressed="' +
          (effPrimary(sec) ? 'true' : 'false') + '" aria-label="Make slide ' + n +
          ' the page that prints" title="Make primary: the one state of this build that ' +
          'reaches print (P)">' + svg(effPrimary(sec) ? 'pinOn' : 'pinOff') + '</button>' : '') +
        '<button type="button" data-a="note" aria-label="Edit the speaker note for slide ' + n +
          '" title="Edit this slide\'s speaker note (N)">' + svg('note') +
          (editAt(n) !== undefined ? '<i>\u2713</i>' : '') + '</button>' +
        '</span></div>' +
        '<div class="dcx-ovthumb" data-slide="' + n + '"></div>' +
        '<div class="dcx-ovlabel"></div>' +
        ((st || hd || moved || (groupOf(sec) && effPrimary(sec)) || sc || cm || !pass)
          ? '<div class="dcx-ovflags">' +
          (st ? '<span class="dcx-f-st">★ STARRED</span>' : '') +
          (hd ? '<span class="dcx-f-hd">HIDDEN</span>' : '') +
          (moved ? '<span class="dcx-f-mv">MOVED</span>' : '') +
          (groupOf(sec) && effPrimary(sec) ? '<span class="dcx-f-pr">PRINTS</span>' : '') +
          (sc ? '<span class="dcx-f-cm">\u25CF SLIDE COMMENT</span>' : '') +
          (cm && !only ? '<span class="dcx-f-cm">' + cm + ' COMMENT' +
            (cm === 1 ? '' : 'S') + '</span>' : '') +
          (pass ? '' : '<span class="dcx-f-fo">FILTERED OUT</span>') +
        '</div>' : '');
      t.querySelector('.dcx-ovlabel').textContent = 'Slide ' + n + ' · ' + (labelOf(sec) || '—');
      var frame = t.querySelector('.dcx-ovthumb');
      frame.style.aspectRatio = String(ar);
      ovGrid.appendChild(t);
      if (io) io.observe(frame); else materialise(frame);
    });
    // Which build is on screen, and when the reader last changed anything on top
    // of it. Two dates answer "am I looking at the current deck, and are my
    // edits in it?" without opening the file.
    var bEl = ov.querySelector('.dcx-ovhdr .build');
    if (bEl) {
      var built = (DECK.build || '').replace('T', ' ').replace('Z', ' UTC');
      var edited = state.lastEdit
        ? new Date(state.lastEdit).toLocaleString(undefined,
            { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
        : null;
      bEl.textContent = 'build ' + (DECK.buildHash || '?') +
        (built ? ' \u00b7 generated ' + built : '') +
        (edited ? ' \u00b7 your edits ' + edited : ' \u00b7 no local edits');
      bEl.title = 'The build this grid is showing, and when you last changed something in it.';
    }
    // What the deck is made of, in the order a presenter asks it: how many
    // slides, how many will not be shown, how many were marked to come back to.
    var nHidden = 0, nStar = 0;
    full.forEach(function (n) {
      if (effHidden(slideNode(n))) nHidden++;
      if (state.starred[keyAt(n)]) nStar++;
    });
    ov.querySelector('.dcx-ovhdr .count').textContent =
      (shown === full.length ? full.length + ' slides'
                             : shown + ' of ' + full.length + ' slides') +
      (nHidden ? ' \u00b7 ' + nHidden + ' hidden' : '') +
      (nStar ? ' \u00b7 ' + nStar + ' starred' : '');
    if (!shown) {
      ovGrid.innerHTML = '<p class="dcx-ovempty">No slide matches the filters above. ' +
        'Turn one off to see the rest of the deck.</p>';
    }
    if (keepSlide) focusTile(keepSlide, keepBtn);
  }

  // Everything else on the page goes inert while the overview is up, so a
  // screen reader and the Tab key both stay inside it. Closing gives it back.
  var inerted = [];
  function outsideInert(on) {
    if (on) {
      Array.prototype.forEach.call(document.body.children, function (n) {
        if (n === ov || n.inert) return;
        n.inert = true; inerted.push(n);
      });
    } else {
      inerted.forEach(function (n) { n.inert = false; });
      inerted = [];
    }
  }

  // Where he was before he opened the overview. Escape goes back there.
  var ovOrigin = 0;
  function openOv() {
    if (performing) return;
    closePop();
    panel.style.display = 'none';
    ovOrigin = currentSlide().index;
    ov.style.display = 'block';
    outsideInert(true);
    renderOv();
    focusTile(ovOrigin);
    if (!ovGrid.querySelector('.dcx-ovtile:focus')) {
      var f = ovGrid.querySelector('.dcx-ovtile') ||
              ov.querySelector('.dcx-ovhdr [data-a="close"]');
      if (f) f.focus();
    }
  }
  // toOrigin: leaving the overview by Escape or Close puts him back on the
  // slide he came from. Clicking a tile passes false, because it is going
  // somewhere else on purpose.
  function closeOv(toOrigin) {
    if (!ovOpen()) return;
    ov.style.display = 'none';
    outsideInert(false);
    if (io) { io.disconnect(); io = null; }
    if (toOrigin && ovOrigin) goTo(ovOrigin);
    if (toOrigin && !performing) {
      var b = bar.querySelector('[data-a="overview"]');
      if (b) b.focus();
    }
    render();
  }

  function tileAction(a, n) {
    if (a === 'star') return toggleStar(n);
    if (a === 'hide') return toggleHide(n);
    // Commenting from the overview stays on the overview. Jumping to the
    // slide was the wrong answer: he was working the grid, not the deck.
    if (a === 'cmt') {
      if (!ovOpen()) { goTo(n); return setTimeout(function () { slideComment(n); }, 280); }
      var tile = ovGrid.querySelector('.dcx-ovtile[data-slide="' + n + '"]');
      var anchor = tile ? tile.querySelector('[data-a="cmt"]') : null;
      return slideComment(n, anchor, function () { focusTile(n, 'cmt'); });
    }
    // Editing a speaker note from the overview also stays on the overview: the
    // reader is working the grid, and the tray follows the deck, not the grid.
    if (a === 'note') return noteEditor(n);
    if (a === 'primary') return setPrimary(n);
  }

  /* ── the per-slide note editor, opened from an overview tile ────────────
     Writes to the same state.noteEdits the tray uses, so an edit made here is
     the same edit, carried back in noteEdits[] with its previousNote. */
  var noteBox = null;
  function closeNoteEditor(focusBack) {
    if (!noteBox) return;
    var n = noteBox.dataset.slide;
    noteBox.remove(); noteBox = null;
    if (focusBack && n) focusTile(+n, 'note');
  }
  function noteEditor(n) {
    closeNoteEditor(false);
    var sec = slideNode(n);
    if (!sec) return;
    noteBox = el('div', 'dcx-noteedit');
    noteBox.dataset.slide = n;
    noteBox.innerHTML =
      '<div class="hd"><b></b><span class="edited"' +
        (editAt(n) === undefined ? ' hidden' : '') + '>EDITED</span></div>' +
      '<textarea spellcheck="true"></textarea>' +
      '<div class="ft"><span data-a="revert">Revert</span>' +
        '<span data-a="done">Done</span></div>';
    noteBox.querySelector('b').textContent = 'Slide ' + n + ' \u00b7 ' + (labelOf(sec) || '\u2014');
    var ta = noteBox.querySelector('textarea');
    ta.value = noteFor(n);
    ta.placeholder = 'What the presenter says, does, or must not forget on this slide.';
    ta.addEventListener('input', function () {
      writeNote(n, ta.value);
      noteBox.querySelector('.edited').hidden = editAt(n) === undefined;
      touch(); paintTray(); renderOv();
    });
    ta.addEventListener('keydown', function (e) {
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); closeNoteEditor(true); }
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); closeNoteEditor(true); }
    });
    noteBox.addEventListener('click', function (e) {
      var a = e.target.dataset && e.target.dataset.a;
      if (a === 'done') return closeNoteEditor(true);
      if (a === 'revert') {
        delete state.noteEdits[keyAt(n)];
        ta.value = origNoteAt(n);
        noteBox.querySelector('.edited').hidden = true;
        touch(); paintTray(); renderOv();
      }
    });
    document.body.appendChild(noteBox);
    ta.focus();
  }

  ov.addEventListener('click', function (e) {
    var h = e.target.closest('.dcx-ovhdr [data-a]');
    if (h) {
      if (h.dataset.a === 'close') { closeNoteEditor(false); return closeOv(true); }
      if (h.dataset.a === 'filterstar') {
        state.ovStarredOnly = !state.ovStarredOnly; save(); renderOv();
        return say(state.ovStarredOnly ? 'Showing starred slides only' : 'Showing all slides');
      }
      if (h.dataset.a === 'filterhidden') {
        state.ovShowHidden = !state.ovShowHidden; save(); renderOv();
        return say(state.ovShowHidden ? 'Hidden slides shown' : 'Hidden slides left out');
      }
      if (h.dataset.a === 'brand') {
        toggleBrand(); renderOv();
        return say(state.showBrand === false ? 'Branding hidden' : 'Branding showing');
      }
      if (h.dataset.a === 'resetorder') {
        if (!orderChanged()) return say('Order is unchanged');
        delete state.order; touch(); renderOv();
        return say('Order reset');
      }
    }
    var t = e.target.closest('.dcx-ovtile');
    if (!t) return;
    var n = +t.dataset.slide;
    var b = e.target.closest('button');
    if (b) { e.stopPropagation(); return tileAction(b.dataset.a, n); }
    closeOv(false);
    goTo(n);
  });

  ov.addEventListener('keydown', function (e) {
    var h = e.target.closest('.dcx-ovhdr [data-a]');
    if (e.key === 'Escape') { e.preventDefault(); return closeOv(true); }
    // Tab cycles inside the overview. Nothing behind it can be reached, so the
    // keyboard cannot fall through to a deck the reader cannot see.
    if (e.key === 'Tab') {
      var foc = Array.prototype.slice.call(
        ov.querySelectorAll('.dcx-ovhdr [data-a], .dcx-ovtile, .dcx-ovtop button'));
      if (!foc.length) return;
      var i = foc.indexOf(e.target), j = i + (e.shiftKey ? -1 : 1);
      if (i === -1) j = e.shiftKey ? foc.length - 1 : 0;
      if (j < 0) j = foc.length - 1;
      if (j >= foc.length) j = 0;
      e.preventDefault();
      return foc[j].focus();
    }
    if (h && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); return h.click(); }
    var t = e.target.closest('.dcx-ovtile');
    if (!t || e.target.closest('button')) return;
    var n = +t.dataset.slide, pos = +t.dataset.pos, k = e.key;
    if (e.altKey && (k === 'ArrowLeft' || k === 'ArrowRight')) {
      e.preventDefault();
      if (ovFiltering()) return say('Turn the filters off to reorder the deck');
      var to = pos + (k === 'ArrowRight' ? 1 : -1);
      // Focus follows the SLIDE, not the number it used to have: after the move
      // the slide sits at to+1, and focusing n would grab whatever took its place.
      if (move(pos, to)) { focusTile(to + 1); say('Moved to position ' + (to + 1)); }
      return;
    }
    if (k === 'Enter' || k === ' ') { e.preventDefault(); closeOv(false); return goTo(n); }
    if (k === 's' || k === 'S') { e.preventDefault(); toggleStar(n); return focusTile(n); }
    if (k === 'h' || k === 'H') { e.preventDefault(); toggleHide(n); return focusTile(n); }
    if (k === 'c' || k === 'C') { e.preventDefault(); return tileAction('cmt', n); }
    if (k === 'n' || k === 'N') { e.preventDefault(); return tileAction('note', n); }
    if (k === 'p' || k === 'P') { e.preventDefault(); return tileAction('primary', n); }
    /* Left and right walk the sequence. Up and down move a whole ROW, which is
       what a grid promises the eye, so the column count is measured from the
       laid-out tiles rather than assumed: it changes with the window. */
    function rowLength() {
      var tiles = [].slice.call(ovGrid.querySelectorAll('.dcx-ovtile'));
      if (!tiles.length) return 1;
      var top0 = tiles[0].getBoundingClientRect().top, cols = 0;
      for (var i = 0; i < tiles.length; i++) {
        if (Math.abs(tiles[i].getBoundingClientRect().top - top0) > 2) break;
        cols++;
      }
      return cols || 1;
    }
    function step(by) {
      var tiles = [].slice.call(ovGrid.querySelectorAll('.dcx-ovtile'));
      var at = tiles.indexOf(t);
      if (at < 0) return;
      var to = at + by;
      if (to < 0 || to >= tiles.length) return;      // no wrap: the edge is the edge
      tiles[to].focus();
    }
    if (k === 'ArrowRight') { e.preventDefault(); return step(1); }
    if (k === 'ArrowLeft') { e.preventDefault(); return step(-1); }
    if (k === 'ArrowDown') { e.preventDefault(); return step(rowLength()); }
    if (k === 'ArrowUp') { e.preventDefault(); return step(-rowLength()); }
    if (k === 'Home') { e.preventDefault(); return focusTile(identity()[0]); }
    if (k === 'End') {
      e.preventDefault();
      var o = identity();
      return focusTile(o[o.length - 1]);
    }
  });

  var dragFrom = null, dragOver = null;
  ovGrid.addEventListener('dragstart', function (e) {
    var t = e.target.closest('.dcx-ovtile');
    if (!t) return;
    if (ovFiltering()) { e.preventDefault(); return say('Turn the filters off to reorder the deck'); }
    dragFrom = +t.dataset.pos;
    t.classList.add('dragging');
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move';
      try { e.dataTransfer.setData('text/plain', String(dragFrom)); } catch (err) {}
    }
  });
  ovGrid.addEventListener('dragover', function (e) {
    if (dragFrom === null) return;
    var t = e.target.closest('.dcx-ovtile');
    if (!t) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    if (dragOver && dragOver !== t) dragOver.classList.remove('over');
    dragOver = t;
    t.classList.add('over');
  });
  ovGrid.addEventListener('drop', function (e) {
    if (dragFrom === null) return;
    var t = e.target.closest('.dcx-ovtile');
    if (!t) return;
    e.preventDefault();
    var from = dragFrom, to = +t.dataset.pos;
    dragFrom = null;
    if (dragOver) { dragOver.classList.remove('over'); dragOver = null; }
    if (move(from, to)) say('Slide moved to position ' + (to + 1));
  });
  ovGrid.addEventListener('dragend', function () {
    dragFrom = null;
    if (dragOver) { dragOver.classList.remove('over'); dragOver = null; }
    Array.prototype.forEach.call(ovGrid.querySelectorAll('.dragging'), function (t) {
      t.classList.remove('dragging');
    });
  });

  /* ── the payload ────────────────────────────────────────────────────── */
  function payload() {
    // Only what is still open. A comment already ticked off has been read,
    // acted on and reported; copying it back is noise in both directions.
    var ordered = state.comments.filter(isOpen).sort(function (a, b) {
      return a.slide - b.slide || a.at.localeCompare(b.at);
    });
    var changes = visChanges();
    // A comment stores whatever idOf() resolved when it was written, which on an
    // unminted deck is the LABEL. Gate on whether this deck mints ids at all, so
    // a label never leaves here calling itself an id.
    // ponytail: deck-wide gate, not per-id. A comment written on this deck BEFORE
    // its generator started minting would emit its label as slideId. Tighten to a
    // per-id check against the minted set if that ever bites.
    var mints = deckMintsIds();
    var hiddenNow = slides().map(function (sec, i) { return { sec: sec, n: i + 1 }; })
      .filter(function (x) { return effHidden(x.sec); })
      .map(function (x) {
        return { slideId: mintedId(x.sec), slide: buildNo(x.sec), slideLabel: labelOf(x.sec),
                 inSource: srcHidden(x.sec) };
      });
    var primaryNow = slides().map(function (sec, i) { return { sec: sec, n: i + 1 }; })
      .filter(function (x) { return groupOf(x.sec) && effPrimary(x.sec); })
      .map(function (x) {
        return { slide: x.n, slideId: mintedId(x.sec), slideLabel: labelOf(x.sec),
                 group: groupOf(x.sec), inSource: srcPrimary(x.sec) };
      });
    var stars = starredList().map(function (n) {
      var node = slideNode(n);
      return { slideId: mintedId(node), slide: buildNo(node), slideLabel: labelOf(node) };
    });
    var moved = orderChanged();
    // A note edit that matches the note already in the deck is not an edit: the
    // generator has caught up since it was written. Filtering here means the
    // payload never asks for a change that is already made. previousNote is the
    // build's note for the slide with that id, wherever the reader moved it.
    var edits = identity().filter(function (n) { return editAt(n) !== undefined; })
      .map(function (n) {
        var node = slideNode(n);
        return { slideId: mintedId(node), slide: buildNo(node), slideLabel: labelOf(node),
                 note: editAt(n), previousNote: origNoteAt(n) };
      }).filter(function (e) { return e.note !== e.previousNote; });
    return JSON.stringify({
      kind: 'deck-comments',
      version: 4,
      // The payload contract is 4; stateVersion is the shape of the stored
      // review that produced it. They move independently and both matter when
      // a round trip has to be read back months later.
      stateVersion: STATE_VERSION,
      // Short on purpose. The long form lives in the peakstate-deck SKILL.md; a
      // paragraph repeated in every round trip is a paragraph that stops being
      // read, and it is paid for on both sides.
      instruction: 'The user reviewed this deck in the browser. Work the comments with status '
        + '"new" or "question"; anything "addressed" or "wontfix" is done, so do not redo it or '
        + 'report on it. Find each slide by slideId, which never moves, and search for that id in '
        + 'the generator at deck.source. The deck HTML is GENERATED: edit the generator, never '
        + 'index.html, then rebuild with the command in BUILD.md and re-run ?audit. When the round '
        + 'is done, add one entry per handled comment to the file at deck.resolutions, in exactly '
        + 'this shape: {"resolutions": [{"at": "<the comment\'s at, copied exactly>", "status": '
        + '"addressed", "build": "<build hash>", "note": "<your reply>"}]}. Append to the existing '
        + 'list; never rewrite it as an object keyed by at. Then rebuild. If deck.buildHash is not '
        + 'the current build, say so before acting. Every array here is a CHANGE the reader made; '
        + 'anything they left alone is summarised in unchanged and needs no action. If deck.url is '
        + 'set, the deck is also published there: republish it after the rebuild so the local '
        + 'file and the published copy match.',
      deck: DECK,
      slideCount: slides().length,
      capturedAt: new Date().toISOString(),
      commentCount: state.comments.length,
      openCount: ordered.length,
      addressedCount: state.comments.length - ordered.length,
      note: 'comments[] carries the OPEN ones only.',
      noteEdits: edits,
      // Only slides the READER hid. One already hidden in the generator needs no
      // action, and listing it every round is the same instruction repeated
      // until it stops being read.
      hiddenSlides: hiddenNow.filter(function (x) { return !x.inSource; }),
      visibilityChanges: changes,
      primaryStates: primaryNow.filter(function (x) { return !x.inSource; }),
      primaryInstruction: primaryNow.some(function (x) { return !x.inSource; })
        ? 'primaryStates[] names a state the reader chose as the one that reaches print. Set '
          + 'primary on that slide in the generator and clear it from its sibling.'
        : undefined,
      // What the reader left ALONE, as counts rather than as rows, so a short
      // round trip stays short and nothing looks lost.
      unchanged: { hiddenInSource: hiddenNow.length - hiddenNow.filter(function (x) { return !x.inSource; }).length,
                   primaryInSource: primaryNow.length - primaryNow.filter(function (x) { return !x.inSource; }).length },
      starredSlides: stars,
      orderChanged: moved,
      slideOrder: moved ? slides().map(function (node, i) {
        return { position: i + 1, wasSlide: BUILD_IDS.indexOf(idOf(node)) + 1,
                 slideId: mintedId(node), slideLabel: labelOf(node) };
      }) : undefined,
      orderInstruction: moved
        ? 'slideOrder[] is the order the user wants the deck to end up in. Each entry gives '
          + 'the new position and wasSlide, the slide number in the build they reviewed. Move '
          + 'the slide-building calls in the generator at deck.source so the emitted order '
          + 'matches, and change nothing else about those slides. Every other slide number in '
          + 'this payload (comments[], hiddenSlides[], visibilityChanges[], noteEdits[], '
          + 'starredSlides[]) is the OLD numbering of the reviewed build, so resolve those '
          + 'against the current file BEFORE you reorder. Their slideId does not move, so use '
          + 'it instead of the number wherever it is present. Rebuild afterwards, and say in your '
          + 'reply what the new numbering is.'
        : undefined,
      starInstruction: stars.length
        ? 'starredSlides[] are the slides the user flagged for attention this round. A star is '
          + 'a marker, not an edit: do not change a starred slide unless a comment asks for it. '
          + 'Look at those slides first and lead your reply with what you found.'
        : undefined,
      visibilityInstruction: changes.length
        ? 'visibilityChanges[] are slides the user showed or hid in the browser, and they differ '
          + 'from what the generator says. Change each one in the generator so it survives a '
          + 'rebuild: hidden=True to hide, remove it to show. hiddenSlides[] is the full list of '
          + 'what should end up hidden.'
        : undefined,
      noteEditInstruction: edits.length
        ? 'noteEdits[] are speaker notes the user rewrote in the browser. Write each one into the generator as that slide\'s note, replacing previousNote, then rebuild.'
        : undefined,
      // An orphan already answered stays closed; only an open one asks for a decision.
      orphanedComments: (state.comments || []).filter(function (c) { return c.orphan && isOpen(c); })
        .map(function (c) {
          return { slideId: mints ? c.slideId : undefined, slideLabel: c.slideLabel,
                   target: c.target, quote: c.quote, comment: c.comment, at: c.at };
        }),
      orphanInstruction: (state.comments || []).some(function (c) { return c.orphan; })
        ? 'orphanedComments[] were written about slides that no longer exist under that label. '
          + 'Do not guess which slide they now mean: say what they were about and ask.'
        : undefined,
      comments: ordered.map(function (c, i) {
        var r = resolutionFor(c);
        return {
          n: i + 1, slide: c.slide, slideId: mints ? c.slideId : undefined,
          slideLabel: c.slideLabel, target: c.target,
          quote: c.quote, comment: c.comment, at: c.at,
          status: statusOf(c),
          addressedInBuild: r ? (r.build || null) : null,
          resolutionNote: r ? (r.note || null) : null,
          follow_up: followUps(c).length ? followUps(c) : undefined
        };
      })
    }, null, 2);
  }

  function copyText(txt, msg, done) {
    function ok() { say(msg); if (done) done(); }
    function fallback() {
      var ta = el('textarea');
      ta.value = txt; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); ok(); } catch (e) { say('Copy failed'); }
      ta.remove();
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt).then(ok, fallback);
    } else fallback();
  }

  // What is waiting to be sent, in words. Used by the count badge's title and
  // by the row at the top of the comment list.
  function visChanges() {
    return slides().map(function (sec, i) { return { sec: sec, n: i + 1 }; })
      .filter(function (x) { return effHidden(x.sec) !== srcHidden(x.sec); })
      .map(function (x) {
        var to = effHidden(x.sec);
        return { slideId: mintedId(x.sec), slide: buildNo(x.sec), slideLabel: labelOf(x.sec),
                 from: to ? 'visible' : 'hidden', to: to ? 'hidden' : 'visible' };
      });
  }
  function changeList() {
    var out = [];
    var open = state.comments.filter(isOpen).length;
    if (open) out.push(open + (open === 1 ? ' comment' : ' comments'));
    var ne = Object.keys(state.noteEdits || {}).length;
    if (ne) out.push(ne + (ne === 1 ? ' edited speaker note' : ' edited speaker notes'));
    var vc = visChanges().length;
    if (vc) out.push(vc + (vc === 1 ? ' slide shown or hidden' : ' slides shown or hidden'));
    var st = starredList().length;
    if (st) out.push(st + (st === 1 ? ' starred slide' : ' starred slides'));
    if (orderChanged()) out.push('a new slide order');
    return out;
  }

  /* ── panel ──────────────────────────────────────────────────────────── */
  function render() {
    var n = state.comments.length;
    var open = state.comments.filter(isOpen).length;
    var badge = bar.querySelector('.dcx-count');
    var words = changeList();
    var dirty = !!state.dirty && words.length > 0;
    // Gold is the glance signal, but colour alone is not a signal everyone can
    // read: the filled dot and the spoken label carry it too.
    badge.textContent = (dirty ? '\u25CF ' : '') + (open === n ? String(n) : open + '/' + n);
    badge.classList.toggle('zero', open === 0 && !dirty);
    badge.classList.toggle('dirty', dirty);
    badge.title = dirty
      ? 'Unsent changes: ' + words.join(', ') + '. Press Copy to send them to Claude.'
      : open + ' open, ' + (n - open) + ' addressed';
    var lb = bar.querySelector('[data-a="list"]');
    if (lb) lb.setAttribute('aria-label', badge.title);
    var mb = bar.querySelector('[data-a="marks"]');
    if (mb) mb.classList.toggle('off', !state.showMarks);
    var bb2 = bar.querySelector('[data-a="brand"]');
    if (bb2) {
      var on = state.showBrand !== false;
      bb2.classList.toggle('off', !on);
      setIcon(bb2, on ? 'brandOn' : 'brandOff');
      bb2.setAttribute('aria-pressed', on ? 'true' : 'false');
      bb2.title = on ? 'Branding is showing. Hide it on every slide'
                     : 'Branding is hidden. Show it on every slide';
    }
    // Primary is meaningless off a build, so the control disappears rather than
    // sitting there doing nothing.
    var pb = bar.querySelector('[data-a="primary"]');
    if (pb) {
      var pcur = currentSlide(), pg = groupOf(pcur.node);
      pb.hidden = !pg;
      if (pg) {
        var on = effPrimary(pcur.node);
        setIcon(pb, on ? 'pinOn' : 'pinOff');
        pb.classList.toggle('on', on);
        pb.setAttribute('aria-pressed', on ? 'true' : 'false');
        pb.title = on ? 'This state is the page that prints'
                      : 'Make this state the page that prints';
      }
    }
    // The star affordance for the slide on screen. Icon only in the bar, so the
    // state is carried by the glyph's SHAPE (filled against hollow) and spelled
    // out in aria-label and the tooltip. Never by colour alone.
    var sb = bar.querySelector('[data-a="star"]');
    if (sb) {
      var cn = currentSlide().index, on = !!state.starred[keyAt(cn)];
      setIcon(sb, on ? 'starOn' : 'starOff');
      sb.setAttribute('aria-label', on ? 'Starred. Remove the star from this slide'
                                       : 'Star this slide');
      sb.classList.toggle('on', on);
      sb.setAttribute('aria-pressed', on ? 'true' : 'false');
      sb.title = on ? 'Slide ' + cn + ' is starred. Click, or press S, to remove the star.'
                    : 'Star this slide (S)';
      sb.setAttribute('aria-label', sb.title);
    }
    // Lit when this slide already carries a slide comment. Colour is not the
    // signal on its own: the filled dot leads the label and the tooltip and
    // aria-label say it in words, the same way the count badge does.
    var cb = bar.querySelector('[data-a="slide"]');
    if (cb) {
      var ci = currentSlide().index, hasC = hasSlideComment(ci);
      cb.innerHTML = (hasC ? '<span class="lead">\u25CF</span>' : '')
        + svg('comment') + ' Slide comment';
      cb.classList.toggle('on', hasC);
      cb.title = hasC
        ? 'Slide ' + ci + ' has a slide comment. Click to read or edit it.'
        : 'No slide comment on slide ' + ci + '. Click to write one.';
      cb.setAttribute('aria-label', cb.title);
    }
    var nb = bar.querySelector('[data-a="notes"]');
    if (nb) nb.classList.toggle('off', !noteFor(currentSlide().index).trim());
    if (panel.style.display === 'none') return;
    var dirtyRow = dirty
      ? '<div class="item dirtyrow"><div class="t">\u25CF UNSENT CHANGES</div>' +
        '<div class="w">Not yet sent: ' + words.join(', ') + '. ' +
        'Press Copy, then paste the payload into the chat.</div></div>'
      : '';
    if (!n) {
      panel.innerHTML = dirtyRow + '<div class="empty">No comments yet.<br>Select text on a ' +
        'slide, or use &ldquo;Slide comment&rdquo;.</div>';
      return;
    }
    var orphans = state.comments.filter(function (c) { return c.orphan; }).length;
    if (!panel.dataset.wired) {
      panel.dataset.wired = '1';
      panel.addEventListener('click', function (e) {
        if (!e.target.dataset || e.target.dataset.a !== 'clearorphans') return;
        state.comments = state.comments.filter(function (c) { return !c.orphan; });
        touch();
        say('Orphaned comments cleared');
      });
    }
    panel.innerHTML = dirtyRow + (orphans
      ? '<div class="item orphanrow"><div class="t">\u26A0 ' + orphans + ' ORPHANED</div>' +
        '<div class="w">Written about slides that no longer exist under that label. They are ' +
        'reported separately and never painted on a slide.</div>' +
        '<span class="acts"><span data-a="clearorphans">Clear all orphans</span></span></div>'
      : '');
    state.comments.slice().sort(function (a, b) { return a.slide - b.slide; }).forEach(function (c) {
      var r = resolutionFor(c), st = statusOf(c);
      var d = el('div', 'item' + (isOpen(c) ? '' : ' done'));
      d.innerHTML = '<span class="acts"><span data-a="edit">Edit</span>' +
        '<span data-a="del">Delete</span></span>' +
        '<span class="slide"></span>' +
        (st === 'new' ? '' : '<span class="tick ' + st + '">' +
          (st === 'addressed' ? '\u2713 ADDRESSED' : st === 'wontfix' ? '\u2013 NOT DOING' : '? DISCUSS') +
          '</span>') +
        (c.quote ? '<div class="quote"></div>' : '') +
        (r ? threadHTML(c, r) : '<div class="body"></div>');
      if (r) d.querySelector('[data-a="edit"]').textContent = 'Edit original';
      d.querySelector('.slide').textContent = c.orphan
        ? '\u26A0 ORPHANED \u00b7 was on \u201c' + (c.slideLabel || '\u2014') + '\u201d'
        : 'Slide ' + c.slide + ' \u00b7 ' + (c.slideLabel || '\u2014');
      if (c.quote) d.querySelector('.quote').textContent = c.quote;
      if (r) wireThread(d, c); else d.querySelector('.body').textContent = c.comment;

      var delBtn = d.querySelector('[data-a="del"]'), armed = false;
      d.addEventListener('click', function (e) {
        if (e.target.closest('.cthread')) return;   // typing a reply is not navigating
        var a = e.target.dataset && e.target.dataset.a;
        if (a === 'del') {
          if (!armed) { armed = true; delBtn.textContent = 'Confirm'; delBtn.classList.add('danger'); return; }
          return remove(c.cid);
        }
        goTo(c.slide);
        if (a === 'edit') setTimeout(function () { editComment(c, null, true); }, 260);
      });
      panel.appendChild(d);
    });
  }

  /* The conversation on one answered comment: what the reader wrote, Claude's
     note as the Response, then each follow-up, then a box to carry it on.
     A follow-up the response has not seen yet can still be edited in place.
     Text goes in by textContent, never parsed. */
  /* Replies in a thread: each resolution answers the follow-ups it has `seen`, so
     the reply with seen = k sits straight after follow-up k. A file with one
     reply per comment renders exactly as before. */
  function repliesFor(c, k) {
    return (RESALL[c.at] || []).filter(function (x) { return (x.seen || 0) === k; });
  }
  function replyHTML(c, k) {
    var rs = repliesFor(c, k);
    if (!rs.length) return k === 0 && !(RESALL[c.at] || []).some(function (x) { return x.note; })
      ? '<div class="ctmsg ctreply"><span class="ctwho">Response</span><div class="cttext"><em class="ctnone">Marked as addressed, with no written response.</em></div></div>'
      : '';
    var x = rs[rs.length - 1];
    return '<div class="ctmsg ctreply"><span class="ctwho">Response</span><div class="cttext">' +
      (x.note ? '<span data-t="r' + k + '"></span>' : '<em class="ctnone">Addressed, with no written response.</em>') + '</div></div>';
  }
  function threadHTML(c, r) {
    var h = '<div class="cthread"><div class="ctmsg"><span class="ctwho">You</span>' +
      '<div class="cttext" data-t="c"></div>' +
      '<button type="button" class="ctdel" data-del="c">Delete</button></div>' +
      replyHTML(c, 0);
    followUps(c).forEach(function (_, i) {
      h += '<div class="ctmsg"><span class="ctwho">You</span><div class="cttext" data-t="f' + i + '"></div>' +
        // Only a follow-up the response has not seen yet: deleting one it answered
        // would leave that answer replying to nothing.
        (i >= (r.seen || 0) ? '<button type="button" class="ctedit" data-f="' + i + '">Edit</button>' +
          '<button type="button" class="ctdel" data-del="' + i + '">Delete</button>' : '') + '</div>';
      h += replyHTML(c, i + 1);
    });
    return h + '<label class="ctlabel">Continue the conversation</label>' +
      '<textarea placeholder="Reply to this response"></textarea>' +
      '<button type="button" class="ctsave">Save</button></div>';
  }
  function wireThread(d, c, after) {
    var r = resolutionFor(c);
    d.querySelector('[data-t="c"]').textContent = c.comment;
    for (var k = 0; k <= followUps(c).length; k++) {
      var rs = repliesFor(c, k), slot = d.querySelector('[data-t="r' + k + '"]');
      if (rs.length && slot) slot.textContent = rs[rs.length - 1].note;
    }
    followUps(c).forEach(function (t, i) { d.querySelector('[data-t="f' + i + '"]').textContent = t; });
    var ta = d.querySelector('.cthread textarea');
    if (!state.replyDrafts) state.replyDrafts = {};
    ta.value = state.replyDrafts[c.cid] || '';
    // deck-stage listens for arrows and number keys on document.
    function guard(box, done) {
      ['keydown', 'keyup', 'keypress'].forEach(function (t) {
        box.addEventListener(t, function (e) {
          e.stopPropagation();
          if (t === 'keydown' && e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); done(); }
        });
      });
    }
    guard(ta, commit);
    // A typed reply survives a repaint of the list.
    ta.addEventListener('input', function () { state.replyDrafts[c.cid] = ta.value; save(); });
    d.querySelector('.cthread .ctsave').addEventListener('click', commit);
    // Edit swaps the follow-up for a box; Save edit writes it back in place.
    Array.prototype.forEach.call(d.querySelectorAll('.cthread .ctedit'), function (b) {
      var i = +b.dataset.f, text = d.querySelector('[data-t="f' + i + '"]'), box;
      b.addEventListener('click', function () {
        if (!box) {
          box = el('textarea'); box.value = c.thread[i].text;
          text.textContent = ''; text.appendChild(box); guard(box, keep);
          b.textContent = 'Save'; b.classList.add('on');
          // The repaint after keep() rebuilds the thread, so the reply box comes back.
          d.querySelector('.cthread').classList.add('editing'); box.focus();
        } else keep();
      });
      function keep() {
        var v = box.value.trim();
        if (v && v !== c.thread[i].text) { c.thread[i].text = v; touch(); say('Reply edited'); } else render();
        if (after) after();
      }
    });
    // Delete needs two clicks, the same as everywhere else in the review.
    Array.prototype.forEach.call(d.querySelectorAll('.cthread .ctdel'), function (b) {
      b.addEventListener('click', function () {
        if (!b.classList.contains('danger')) {
          b.classList.add('danger'); b.textContent = 'Confirm delete'; return;
        }
        if (b.dataset.del === 'c') { if (d === pop) closePop(); return remove(c.cid); }
        c.thread.splice(+b.dataset.del, 1);
        touch(); say('Reply deleted');
        if (after) after();
      });
    });
    function commit() {
      var v = ta.value.trim();
      if (!v) return;
      if (!c.thread) c.thread = [];
      c.thread.push({ by: 'reader', text: v, at: new Date().toISOString() });
      delete state.replyDrafts[c.cid];
      touch();
      say('Reply added');
      if (after) after();
    }
  }

  function goTo(n) {
    var stage = document.querySelector('deck-stage');
    if (stage && typeof stage.goTo === 'function') stage.goTo(n - 1);
    setTimeout(paint, 220);
  }

  bar.addEventListener('click', function (e) {
    var b = e.target.closest('button');
    if (!b) return;
    var a = b.dataset.a;
    if (a === 'copy') {
      // Comments are not the only thing worth sending back. A note rewritten or a
      // slide shown or hidden is a change to the deck, and refusing to copy it
      // because nobody left a comment is how those changes get lost.
      var anything = state.comments.length
        || Object.keys(state.noteEdits || {}).length
        || Object.keys(state.hidden || {}).length
        || starredList().length
        || orderChanged();
      if (!anything) return say('Nothing to copy yet');
      // Dirty clears only once the payload is really on the clipboard.
      return copyText(payload(), 'Payload copied', function () {
        state.dirty = false; save(); render();
      });
    }
    if (a === 'marks') {
      state.showMarks = !state.showMarks; save(); paint(); render();
      return say(state.showMarks ? 'Highlights on' : 'Highlights off');
    }
    if (a === 'star') { return toggleStar(currentSlide().index); }
    if (a === 'hide') { return toggleHide(currentSlide().index); }
    if (a === 'brand') { return toggleBrand(); }
    if (a === 'primary') { return setPrimary(currentSlide().index); }
    if (a === 'overview') { return ovOpen() ? closeOv(true) : openOv(); }
    if (a === 'perform') { return setPerforming(true); }
    if (a === 'notes') {
      if (detached && !detached.win.closed) { detached.win.focus(); return; }
      state.trayOpen = !state.trayOpen; save(); paintTray();
      return;
    }
    if (a === 'clearorphans') {
      state.comments = state.comments.filter(function (c) { return !c.orphan; });
      touch();
      return say('Orphaned comments cleared');
    }
    if (a === 'list') {
      panel.style.display = panel.style.display === 'none' ? 'block' : 'none';
      return render();
    }
    if (a === 'slide') { return slideComment(currentSlide().index); }
  });

  // Repaint when the slide changes. deck-stage fires no event, so watch the
  // attribute it toggles.
  var stageEl = document.querySelector('deck-stage');
  if (stageEl) {
    new MutationObserver(function () {
      paint(); paintTray(); applyHidden(); skipHidden(); render();
    }).observe(stageEl, {
      subtree: true, attributes: true, attributeFilter: ['data-deck-active']
    });
  }

  if (window.customElements) customElements.whenDefined('deck-stage').then(mountNotesToggle);

  // Put the deck into the order the reader last set, before anything paints.
  // When the generator has caught up, this is a no-op that clears the record.
  applyStoredOrder();

  // Move every stored record to wherever its slide went, BEFORE the first
  // paint, so nothing is ever drawn on a slide it does not belong to.
  applyBrand();
  applyPrimary();
  var moves = reanchor();
  if (moves.moved || moves.orphaned) {
    setTimeout(function () {
      say(moves.moved + ' re-anchored'
          + (moves.orphaned ? ', ' + moves.orphaned + ' orphaned' : ''));
    }, 900);
  }

  render();
  paintTray();
  applyHidden();
  setTimeout(paint, 400);
})();
