/**
 * <deck-stage> — reusable web component for HTML decks.
 *
 * Handles:
 *  (a) speaker notes — reads <script type="application/json" id="speaker-notes">
 *      and posts {slideIndexChanged: N} to the parent window on nav.
 *  (b) keyboard navigation — ←/→, PgUp/PgDn, Space, Home/End, number keys.
 *  (c) press R to reset to slide 0 (with a tasteful keyboard hint).
 *  (d) bottom-center overlay showing slide count + hints, fades out on idle.
 *  (e) auto-scaling — inner canvas is a fixed design size (default 1920×1080)
 *      scaled with `transform: scale()` to fit the viewport, letterboxed.
 *      Set the `noscale` attribute to render at authored size (1:1) — the
 *      PPTX exporter sets this so its DOM capture sees unscaled geometry.
 *      `setReserve({right, bottom})` shrinks the fit region so a docked
 *      panel (the speaker-notes panel) never covers the slide.
 *  (f) print — `@media print` lays every slide out as its own page at the
 *      design size, so the browser's Print → Save as PDF produces a clean
 *      one-page-per-slide PDF with no extra setup.
 *  (g) thumbnail rail — resizable left-hand column of per-slide thumbnails
 *      (static clones). Click to navigate; ↑/↓ with a thumbnail focused to
 *      step between slides; drag to reorder; right-click for
 *      Skip / Move up / Move down / Delete (opens a Cancel/Delete confirm
 *      dialog). Drag the rail's right edge to resize; width persists to
 *      localStorage. Skipped slides carry `data-deck-skip`, are dimmed in
 *      the rail, omitted from prev/next navigation, and hidden at print.
 *      The rail is suppressed in presenting mode, on `noscale`, and via
 *      the `no-rail` attribute. Rail mutations dispatch a `deckchange`
 *      CustomEvent on the element: detail = {action, from, to, slide}.
 *
 * Slides are HIDDEN, not unmounted. Non-active slides stay in the DOM with
 * `visibility: hidden` + `opacity: 0`, so their state (videos, iframes,
 * form inputs, React trees) is preserved across navigation.
 *
 * Lifecycle event — the component dispatches a `slidechange` CustomEvent on
 * itself whenever the active slide changes (including the initial mount).
 * The event bubbles and composes out of shadow DOM, so you can listen on
 * the <deck-stage> element or on document:
 *
 *   document.querySelector('deck-stage').addEventListener('slidechange', (e) => {
 *     e.detail.index         // new 0-based index
 *     e.detail.previousIndex // previous index, or -1 on init
 *     e.detail.total         // total slide count
 *     e.detail.slide         // the new active slide element
 *     e.detail.previousSlide // the prior slide element, or null on init
 *     e.detail.reason        // 'init' | 'keyboard' | 'click' | 'tap' | 'api'
 *   });
 *
 * Persistence: none at the deck level. A framing host keeps the current slide
 * in its own URL and re-delivers it on load as #N, or as slide=N beside a
 * review seed (#review=…&slide=N). The deck posts {type:'deck-slide', slide}
 * to its parent on every change so the host can follow. A bare load with no
 * hash always starts at slide 1.
 *
 * Usage:
 *   <style>deck-stage:not(:defined){visibility:hidden}</style>
 *   <deck-stage width="1920" height="1080">
 *     <section data-label="Title">...</section>
 *     <section data-label="Agenda">...</section>
 *   </deck-stage>
 *   <script src="deck-stage.js"></script>
 *
 * The :not(:defined) rule prevents a flash of the first slide at its
 * authored styles before this script runs and attaches the shadow root.
 *
 * Slides are the direct element children of <deck-stage>. Each slide is
 * automatically tagged with:
 *   - data-screen-label="NN Label"   (1-indexed, for comment flow)
 *   - data-om-validate="no_overflowing_text,no_overlapping_text,slide_sized_text"
 */

(() => {
  const DESIGN_W_DEFAULT = 1920;
  const DESIGN_H_DEFAULT = 1080;
  const OVERLAY_HIDE_MS = 1800;
  const VALIDATE_ATTR = 'no_overflowing_text,no_overlapping_text,slide_sized_text';

  const pad2 = (n) => String(n).padStart(2, '0');

  const stylesheet = `
    :host {
      position: fixed;
      inset: 0;
      display: block;
      background: #000;
      color: #fff;
      font-family: -apple-system, BlinkMacSystemFont, "Helvetica Neue", Helvetica, Arial, sans-serif;
      overflow: hidden;
    }

    .stage {
      position: absolute;
      inset: 0;
      display: flex;
      align-items: center;
      justify-content: center;
    }

    .canvas {
      position: relative;
      transform-origin: center center;
      flex-shrink: 0;
      background: #fff;
      will-change: transform;
    }

    /* Slides live in light DOM (via <slot>) so authored CSS still applies.
       We absolutely position each slotted child to stack them. */
    ::slotted(*) {
      position: absolute !important;
      inset: 0 !important;
      width: 100% !important;
      height: 100% !important;
      box-sizing: border-box !important;
      overflow: hidden;
      opacity: 0;
      pointer-events: none;
      visibility: hidden;
    }
    ::slotted([data-deck-active]) {
      opacity: 1;
      pointer-events: auto;
      visibility: visible;
    }

    /* Tap zones for mobile — back/forward thirds like Stories.
       Transparent, no visible UI, don't block the overlay. */
    .tapzones {
      position: fixed;
      inset: 0;
      display: flex;
      z-index: 2147482000;
      pointer-events: none;
    }
    .tapzone {
      flex: 1;
      pointer-events: auto;
      -webkit-tap-highlight-color: transparent;
    }
    /* Only activate tap zones on coarse pointers (touch devices). */
    @media (hover: hover) and (pointer: fine) {
      .tapzones { display: none; }
    }

    .overlay {
      position: fixed;
      left: 50%;
      bottom: 22px;
      transform: translate(-50%, 6px) scale(0.92);
      filter: blur(6px);
      display: flex;
      align-items: center;
      gap: 4px;
      padding: 4px;
      background: #000;
      color: #fff;
      border-radius: 999px;
      font-size: 12px;
      font-feature-settings: "tnum" 1;
      letter-spacing: 0.01em;
      opacity: 0;
      pointer-events: none;
      transition: opacity 260ms ease, transform 260ms cubic-bezier(.2,.8,.2,1), filter 260ms ease;
      transform-origin: center bottom;
      z-index: 2147483000;
      user-select: none;
    }
    .overlay[data-visible] {
      opacity: 1;
      pointer-events: auto;
      transform: translate(-50%, 0) scale(1);
      filter: blur(0);
    }

    .btn {
      appearance: none;
      -webkit-appearance: none;
      background: transparent;
      border: 0;
      margin: 0;
      padding: 0;
      color: inherit;
      font: inherit;
      cursor: default;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      height: 28px;
      min-width: 28px;
      border-radius: 999px;
      color: rgba(255,255,255,0.72);
      transition: background 140ms ease, color 140ms ease;
      -webkit-tap-highlight-color: transparent;
    }
    .btn:hover { background: rgba(255,255,255,0.12); color: #fff; }
    .btn:active { background: rgba(255,255,255,0.18); }
    .btn:focus { outline: none; }
    .btn:focus-visible { outline: none; }
    .btn::-moz-focus-inner { border: 0; }
    .btn svg { width: 14px; height: 14px; display: block; }
    .btn.reset {
      font-size: 11px;
      font-weight: 500;
      letter-spacing: 0.02em;
      padding: 0 10px 0 12px;
      gap: 6px;
      color: rgba(255,255,255,0.72);
    }
    .btn.reset .kbd {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: 16px;
      height: 16px;
      padding: 0 4px;
      font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
      font-size: 10px;
      line-height: 1;
      color: rgba(255,255,255,0.88);
      background: rgba(255,255,255,0.12);
      border-radius: 4px;
    }

    .count {
      font-variant-numeric: tabular-nums;
      color: #fff;
      font-weight: 500;
      padding: 0 8px;
      min-width: 42px;
      text-align: center;
      font-size: 12px;
    }
    .count .sep { color: rgba(255,255,255,0.45); margin: 0 3px; font-weight: 400; }
    .count .total { color: rgba(255,255,255,0.55); }

    .divider {
      width: 1px;
      height: 14px;
      background: rgba(255,255,255,0.18);
      margin: 0 2px;
    }

    /* ── Thumbnail rail ──────────────────────────────────────────────────
       Fixed column on the left; each thumbnail is a static deep-clone of
       the light-DOM slide scaled into a 16:9 (or design-aspect) frame. The
       stage re-fits around it (see _fit); hidden during present / noscale
       / print so capture geometry and fullscreen output are unchanged. */
    .rail {
      position: fixed;
      left: 0;
      top: 0;
      bottom: 0;
      width: var(--deck-rail-w, 188px);
      background: #141414;
      border-right: 1px solid rgba(255,255,255,0.08);
      overflow-y: auto;
      overflow-x: hidden;
      padding: 12px 10px;
      box-sizing: border-box;
      display: flex;
      flex-direction: column;
      gap: 12px;
      z-index: 2147482500;
      scrollbar-width: thin;
      scrollbar-color: rgba(255,255,255,0.18) transparent;
    }
    .rail::-webkit-scrollbar { width: 8px; }
    .rail::-webkit-scrollbar-track { background: transparent; margin: 2px; }
    .rail::-webkit-scrollbar-thumb {
      background: rgba(255,255,255,0.18);
      border-radius: 4px;
      border: 2px solid transparent;
      background-clip: content-box;
    }
    .rail::-webkit-scrollbar-thumb:hover {
      background: rgba(255,255,255,0.28);
      border: 2px solid transparent;
      background-clip: content-box;
    }
    :host([no-rail]) .rail,
    :host([noscale]) .rail { display: none; }
    .rail[data-presenting] { display: none; }
    /* User-driven show/hide (the TweaksPanel toggle) slides instead of
       popping. Transitions are gated on :host([data-rail-anim]) — set only
       for the 200ms around the toggle — so window-resize and rail-width
       drag (which also call _fit) don't lag behind the cursor. */
    .rail[data-user-hidden] { transform: translateX(-100%); }
    :host([data-rail-anim]) .rail { transition: transform 200ms cubic-bezier(.3,.7,.4,1); }
    :host([data-rail-anim]) .stage { transition: left 200ms cubic-bezier(.3,.7,.4,1); }
    :host([data-rail-anim]) .canvas { transition: transform 200ms cubic-bezier(.3,.7,.4,1); }
    /* transition shorthand replaces rather than merges — repeat the base
       .overlay opacity/transform/filter transitions so visibility changes
       during the 200ms toggle window still fade instead of popping. */
    :host([data-rail-anim]) .overlay {
      transition: margin-left 200ms cubic-bezier(.3,.7,.4,1),
                  opacity 260ms ease,
                  transform 260ms cubic-bezier(.2,.8,.2,1),
                  filter 260ms ease;
    }
    :host([data-rail-anim]) .tapzones { transition: left 200ms cubic-bezier(.3,.7,.4,1); }

    .thumb {
      position: relative;
      display: flex;
      align-items: flex-start;
      gap: 8px;
      cursor: pointer;
      user-select: none;
    }
    .thumb .num {
      width: 16px;
      flex-shrink: 0;
      font-size: 11px;
      font-weight: 500;
      text-align: right;
      color: rgba(255,255,255,0.55);
      padding-top: 2px;
      font-variant-numeric: tabular-nums;
    }
    .thumb .frame {
      position: relative;
      flex: 1;
      min-width: 0;
      aspect-ratio: var(--deck-aspect);
      background: #fff;
      border-radius: 4px;
      outline: 2px solid transparent;
      outline-offset: 0;
      overflow: hidden;
      transition: outline-color 120ms ease;
    }
    .thumb:hover .frame { outline-color: rgba(255,255,255,0.25); }
    .thumb { outline: none; }
    .thumb:focus-visible .frame { outline-color: rgba(255,255,255,0.5); }
    .thumb[data-current] .num { color: #fff; }
    .thumb[data-current] .frame { outline-color: #D97757; }
    .thumb[data-dragging] { opacity: 0.35; }
    .thumb::before {
      content: '';
      position: absolute;
      left: 24px;
      right: 0;
      height: 3px;
      border-radius: 2px;
      background: #D97757;
      opacity: 0;
      pointer-events: none;
    }
    .thumb[data-drop="before"]::before { top: -8px; opacity: 1; }
    .thumb[data-drop="after"]::before { bottom: -8px; opacity: 1; }
    .thumb[data-skip] .frame { opacity: 0.35; }
    .thumb[data-skip] .frame::after {
      content: 'Skipped';
      position: absolute;
      inset: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      background: rgba(0,0,0,0.45);
      color: #fff;
      font-size: 10px;
      font-weight: 500;
      letter-spacing: 0.04em;
    }

    .ctxmenu {
      position: fixed;
      min-width: 150px;
      padding: 4px;
      background: #242424;
      border: 1px solid rgba(255,255,255,0.12);
      border-radius: 7px;
      box-shadow: 0 8px 24px rgba(0,0,0,0.45);
      z-index: 2147483100;
      display: none;
      font-size: 12px;
    }
    .ctxmenu[data-open] { display: block; }
    .ctxmenu button {
      display: block;
      width: 100%;
      appearance: none;
      border: 0;
      background: transparent;
      color: #e8e8e8;
      font: inherit;
      text-align: left;
      padding: 6px 10px;
      border-radius: 4px;
      cursor: pointer;
    }
    .ctxmenu button:hover:not(:disabled) { background: rgba(255,255,255,0.08); }
    .ctxmenu button:disabled { opacity: 0.35; cursor: default; }
    .ctxmenu hr {
      border: 0;
      border-top: 1px solid rgba(255,255,255,0.1);
      margin: 4px 2px;
    }

    .rail-resize {
      position: fixed;
      left: calc(var(--deck-rail-w, 188px) - 3px);
      top: 0;
      bottom: 0;
      width: 6px;
      cursor: col-resize;
      z-index: 2147482600;
      touch-action: none;
    }
    .rail-resize:hover,
    .rail-resize[data-dragging] { background: rgba(255,255,255,0.12); }
    :host([no-rail]) .rail-resize,
    :host([noscale]) .rail-resize,
    .rail[data-presenting] + .rail-resize,
    .rail[data-user-hidden] + .rail-resize { display: none; }

    /* Delete-confirm popup — matches the SPA's ConfirmDialog layout
       (title + message body, depressed footer with Cancel / Delete). */
    .confirm-backdrop {
      position: fixed;
      inset: 0;
      background: rgba(0,0,0,0.45);
      z-index: 2147483200;
      display: none;
      align-items: center;
      justify-content: center;
    }
    .confirm-backdrop[data-open] { display: flex; }
    .confirm {
      width: 320px;
      max-width: calc(100vw - 32px);
      background: #2a2a2a;
      color: #e8e8e8;
      border: 1px solid rgba(255,255,255,0.12);
      border-radius: 12px;
      box-shadow: 0 12px 32px rgba(0,0,0,0.5);
      overflow: hidden;
      font-family: inherit;
      animation: deck-confirm-in 0.18s ease;
    }
    @keyframes deck-confirm-in {
      from { opacity: 0; transform: scale(0.96); }
      to { opacity: 1; transform: scale(1); }
    }
    .confirm .body { padding: 20px 20px 16px; }
    .confirm .title { font-size: 14px; font-weight: 600; margin-bottom: 4px; }
    .confirm .msg { font-size: 13px; line-height: 1.5; color: rgba(255,255,255,0.65); }
    .confirm .footer {
      padding: 14px 20px;
      background: #1f1f1f;
      border-top: 1px solid rgba(255,255,255,0.08);
      display: flex;
      justify-content: flex-end;
      gap: 8px;
    }
    .confirm button {
      appearance: none;
      font: inherit;
      font-size: 13px;
      font-weight: 500;
      padding: 8px 16px;
      border-radius: 8px;
      cursor: pointer;
    }
    .confirm .cancel {
      background: transparent;
      border: 0;
      color: rgba(255,255,255,0.8);
    }
    .confirm .cancel:hover { background: rgba(255,255,255,0.08); }
    .confirm .danger {
      background: #c96442;
      border: 1px solid rgba(0,0,0,0.15);
      color: #fff;
      box-shadow: 0 1px 3px rgba(166,50,68,0.3), 0 2px 6px rgba(166,50,68,0.18);
    }
    .confirm .danger:hover { background: #b5563a; }

    /* ── Print: one page per slide, no chrome ────────────────────────────
       The screen layout stacks every slide at inset:0 inside a scaled
       canvas; for print we want them in document flow at the authored
       design size so the browser paginates one slide per sheet. The
       @page size is set from the width/height attributes via the inline
       <style id="deck-stage-print-page"> that connectedCallback injects
       into <head> (the @page at-rule has no effect inside shadow DOM). */
    @media print {
      :host {
        position: static;
        inset: auto;
        background: none;
        overflow: visible;
        color: inherit;
      }
      .stage { position: static; display: block; }
      .canvas {
        transform: none !important;
        width: auto !important;
        height: auto !important;
        background: none;
        will-change: auto;
      }
      ::slotted(*) {
        position: relative !important;
        inset: auto !important;
        width: var(--deck-design-w) !important;
        height: var(--deck-design-h) !important;
        box-sizing: border-box !important;
        opacity: 1 !important;
        visibility: visible !important;
        pointer-events: auto;
        break-after: page;
        page-break-after: always;
        break-inside: avoid;
        overflow: hidden;
      }
      /* :last-child alone isn't enough once data-deck-skip hides the
         trailing slide(s) — the last *visible* slide still carries
         break-after:page and prints a blank sheet. _markLastVisible()
         maintains data-deck-last-visible on the last non-skipped slide. */
      ::slotted(*:last-child),
      ::slotted([data-deck-last-visible]) {
        break-after: auto;
        page-break-after: auto;
      }
      ::slotted([data-deck-skip]) { display: none !important; }
      .overlay, .tapzones, .rail, .rail-resize, .ctxmenu, .confirm-backdrop { display: none !important; }
    }
  `;

  class DeckStage extends HTMLElement {
    static get observedAttributes() { return ['width', 'height', 'noscale', 'no-rail']; }

    constructor() {
      super();
      this._root = this.attachShadow({ mode: 'open' });
      this._index = 0;
      this._slides = [];
      this._notes = [];
      this._hideTimer = null;
      this._mouseIdleTimer = null;
      this._menuIndex = -1;

      this._onKey = this._onKey.bind(this);
      this._onResize = this._onResize.bind(this);
      this._onSlotChange = this._onSlotChange.bind(this);
      this._onMouseMove = this._onMouseMove.bind(this);
      this._onTapBack = this._onTapBack.bind(this);
      this._onTapForward = this._onTapForward.bind(this);
      this._onMessage = this._onMessage.bind(this);
      // Capture-phase close so a click anywhere dismisses the menu, but
      // ignore clicks that land inside the menu itself — otherwise the
      // capture handler runs before the menu's own (bubble) handler and
      // clears _menuIndex out from under it.
      this._onDocClick = (e) => {
        if (this._menu && e.composedPath && e.composedPath().includes(this._menu)) return;
        this._closeMenu();
      };
    }

    get designWidth() {
      return parseInt(this.getAttribute('width'), 10) || DESIGN_W_DEFAULT;
    }
    get designHeight() {
      return parseInt(this.getAttribute('height'), 10) || DESIGN_H_DEFAULT;
    }

    connectedCallback() {
      // Presenter-view popup loads deckUrl?_snthumb=...#N for its prev/cur/
      // next thumbnails — the rail has no business rendering inside those
      // (wrong scale, and it offsets the stage so the thumb shows a gutter).
      if (/[?&]_snthumb=/.test(location.search)) this.setAttribute('no-rail', '');
      this._render();
      this._loadNotes();
      this._syncPrintPageRule();
      window.addEventListener('keydown', this._onKey);
      window.addEventListener('resize', this._onResize);
      window.addEventListener('mousemove', this._onMouseMove, { passive: true });
      window.addEventListener('message', this._onMessage);
      window.addEventListener('click', this._onDocClick, true);
      // Rail is off until the host posts __omelette_rail_enabled (feature-
      // flagged during soft-launch). Observers and thumbnail DOM are not
      // created until then, so flag-off decks pay only the parse cost of
      // the rail code, not its runtime.
      this._railEnabled = false;
      // Initial collection + layout happens via slotchange, which fires on mount.
    }

    _enableRail() {
      if (this._railEnabled) return;
      this._railEnabled = true;
      // Per-viewer preference — restored alongside rail width. Default on;
      // only a stored '0' (from the TweaksPanel toggle) hides it.
      this._railVisible = true;
      try {
        if (localStorage.getItem('deck-stage.railVisible') === '0') this._railVisible = false;
      } catch (e) {}
      // Live thumbnail updates: watch the light-DOM slides for content
      // edits and re-clone just the affected thumb(s), debounced. Ignore
      // the data-deck-* / data-screen-label / data-om-validate attributes
      // this component itself writes so nav and skip don't trigger
      // spurious refreshes.
      const OWN_ATTRS = /^data-(deck-|screen-label$|om-validate$)/;
      this._liveDirty = new Set();
      this._liveObserver = new MutationObserver((records) => {
        for (const r of records) {
          if (r.type === 'attributes' && OWN_ATTRS.test(r.attributeName || '')) continue;
          let n = r.target;
          while (n && n.parentElement !== this) n = n.parentElement;
          if (n && this._slideSet && this._slideSet.has(n)) this._liveDirty.add(n);
        }
        if (this._liveDirty.size && !this._liveTimer) {
          this._liveTimer = setTimeout(() => {
            this._liveTimer = null;
            this._liveDirty.forEach((s) => this._refreshThumb(s));
            this._liveDirty.clear();
          }, 200);
        }
      });
      this._liveObserver.observe(this, {
        subtree: true, childList: true, characterData: true, attributes: true,
      });
      // Lazy thumbnail materialization — clone the slide only when its
      // frame scrolls into (or near) the rail viewport. rootMargin gives
      // ~4 thumbs of pre-load so fast scrolling doesn't flash blanks.
      this._railObserver = new IntersectionObserver((entries) => {
        entries.forEach((e) => {
          if (e.isIntersecting && e.target.__deckThumb) {
            this._materialize(e.target.__deckThumb);
          }
        });
      }, { root: this._rail, rootMargin: '400px 0px' });
      // Tweaks typically change CSS vars / attrs OUTSIDE <deck-stage>
      // (on <html>, <body>, a wrapper div, or a <style> tag), which
      // _liveObserver can't see. Re-snapshot author CSS (constructable
      // sheet is shared by reference, so one replaceSync updates every
      // thumb shadow root) and re-sync each thumb host's attrs + custom
      // properties. In-slide DOM mutations are _liveObserver's job.
      // Debounced so slider drags don't thrash.
      this._onTweakChange = () => {
        clearTimeout(this._tweakTimer);
        this._tweakTimer = setTimeout(() => {
          this._snapshotAuthorCss();
          // One getComputedStyle for the whole batch — each
          // getPropertyValue read below reuses the same computed style
          // as long as nothing invalidates layout between thumbs.
          const cs = getComputedStyle(this);
          (this._thumbs || []).forEach((t) => {
            if (t.host) this._syncThumbHostAttrs(t.host, cs);
          });
        }, 120);
      };
      window.addEventListener('tweakchange', this._onTweakChange);
      this._snapshotAuthorCss();
      // Build the rail now that it's enabled — slotchange already fired,
      // so _renderRail's early-return skipped the initial build.
      this._syncRailHidden();
      this._renderRail();
      this._fit();
    }

    /** Snapshot document stylesheets into a constructable sheet that each
     *  thumbnail's nested shadow root adopts — so author CSS styles the
     *  cloned slide content without touching this component's chrome.
     *  Cross-origin sheets throw on .cssRules — skip them. Re-callable:
     *  the existing constructable sheet is reused via replaceSync so every
     *  already-adopted shadow root picks up the fresh CSS without re-adopt. */
    _snapshotAuthorCss() {
      // :root in an adopted sheet inside a shadow root matches nothing
      // (only the document root qualifies), so author rules like
      // `:root[data-voice="modern"] .serif` never reach the clones.
      // Rewrite :root → :host and mirror <html>'s data-*/class/lang onto
      // each thumb host (see _syncThumbHostAttrs) so the same selectors
      // match inside the thumbnail's shadow tree.
      const authorCss = Array.from(document.styleSheets).map((sh) => {
        try {
          return Array.from(sh.cssRules).map((r) => r.cssText).join('\n');
        } catch (e) { return ''; }
      }).join('\n')
        // The shadow host is featureless outside the functional :host(...)
        // form, so any compound on :root — [attr], .class, #id, :pseudo —
        // must become :host(<compound>) not :host<compound>. Same for the
        // html type selector (Tailwind class-strategy dark mode emits
        // html.dark; Pico uses html[data-theme]), which has nothing to
        // match inside the thumb's shadow tree.
        .replace(/:root((?:\[[^\]]*\]|[.#][-\w]+|:[-\w]+(?:\([^)]*\))?)+)/g, ':host($1)')
        .replace(/:root\b/g, ':host')
        .replace(/(^|[\s,>~+(}])html((?:\[[^\]]*\]|[.#][-\w]+|:[-\w]+(?:\([^)]*\))?)+)(?![-\w])/g, '$1:host($2)')
        .replace(/(^|[\s,>~+(}])html(?![-\w])/g, '$1:host');
      // Every custom property the author references. _syncThumbHostAttrs
      // mirrors each one's *computed* value at <deck-stage> onto the
      // thumb host so the live value wins over the :host default above
      // regardless of which ancestor the tweak wrote to (<html>, <body>,
      // a wrapper div, or the deck-stage element itself all inherit
      // down to getComputedStyle(this)).
      this._authorVars = new Set(authorCss.match(/--[\w-]+/g) || []);
      try {
        if (!this._adoptedSheet) this._adoptedSheet = new CSSStyleSheet();
        this._adoptedSheet.replaceSync(authorCss);
      } catch (e) {
        this._adoptedSheet = null;
        this._authorCss = authorCss;
      }
    }

    _syncThumbHostAttrs(host, cs) {
      const de = document.documentElement;
      // setAttribute overwrites but can't delete — an attr removed from
      // <html> (toggleAttribute off, classList emptied) would linger on
      // the host and :host([data-*]) / :host(.foo) rules would keep
      // matching. Remove stale mirrored attrs first; iterate backward
      // because removeAttribute mutates the live NamedNodeMap.
      for (let i = host.attributes.length - 1; i >= 0; i--) {
        const n = host.attributes[i].name;
        if ((n.startsWith('data-') || n === 'class' || n === 'lang')
            && !de.hasAttribute(n)) {
          host.removeAttribute(n);
        }
      }
      for (const a of de.attributes) {
        if (a.name.startsWith('data-') || a.name === 'class' || a.name === 'lang') {
          host.setAttribute(a.name, a.value);
        }
      }
      // The :root→:host rewrite in _snapshotAuthorCss pins each custom
      // property to its stylesheet default on the thumb host, shadowing
      // the live value that would otherwise inherit. Tweaks can write the
      // live value on any ancestor — <html>, <body>, a wrapper div, the
      // deck-stage element — so read it as the *computed* value at
      // <deck-stage> (which sees the whole inheritance chain) rather than
      // trying to guess which element the author wrote to. Inline on the
      // host beats the :host{} rule. remove-stale covers vars dropped
      // from the stylesheet between snapshots.
      const vars = this._authorVars || new Set();
      for (let i = host.style.length - 1; i >= 0; i--) {
        const p = host.style[i];
        if (p.startsWith('--') && !vars.has(p)) host.style.removeProperty(p);
      }
      const live = cs || getComputedStyle(this);
      vars.forEach((p) => {
        const v = live.getPropertyValue(p);
        if (v) host.style.setProperty(p, v.trim());
        else host.style.removeProperty(p);
      });
    }

    disconnectedCallback() {
      window.removeEventListener('keydown', this._onKey);
      window.removeEventListener('resize', this._onResize);
      window.removeEventListener('mousemove', this._onMouseMove);
      window.removeEventListener('message', this._onMessage);
      window.removeEventListener('click', this._onDocClick, true);
      if (this._hideTimer) clearTimeout(this._hideTimer);
      if (this._mouseIdleTimer) clearTimeout(this._mouseIdleTimer);
      if (this._liveTimer) clearTimeout(this._liveTimer);
      if (this._tweakTimer) clearTimeout(this._tweakTimer);
      if (this._railAnimTimer) clearTimeout(this._railAnimTimer);
      if (this._scaleRaf) cancelAnimationFrame(this._scaleRaf);
      if (this._liveObserver) this._liveObserver.disconnect();
      if (this._railObserver) this._railObserver.disconnect();
      if (this._onTweakChange) window.removeEventListener('tweakchange', this._onTweakChange);
    }

    attributeChangedCallback() {
      if (this._canvas) {
        this._canvas.style.width = this.designWidth + 'px';
        this._canvas.style.height = this.designHeight + 'px';
        this._canvas.style.setProperty('--deck-design-w', this.designWidth + 'px');
        this._canvas.style.setProperty('--deck-design-h', this.designHeight + 'px');
        if (this._rail) {
          this._rail.style.setProperty('--deck-aspect', this.designWidth + '/' + this.designHeight);
        }
        this._fit();
        this._scaleThumbs();
        this._syncPrintPageRule();
      }
    }

    _render() {
      const style = document.createElement('style');
      style.textContent = stylesheet;

      const stage = document.createElement('div');
      stage.className = 'stage';

      const canvas = document.createElement('div');
      canvas.className = 'canvas';
      canvas.style.width = this.designWidth + 'px';
      canvas.style.height = this.designHeight + 'px';
      canvas.style.setProperty('--deck-design-w', this.designWidth + 'px');
      canvas.style.setProperty('--deck-design-h', this.designHeight + 'px');

      const slot = document.createElement('slot');
      slot.addEventListener('slotchange', this._onSlotChange);
      canvas.appendChild(slot);
      stage.appendChild(canvas);

      // Tap zones (mobile): left third = back, right third = forward.
      const tapzones = document.createElement('div');
      tapzones.className = 'tapzones export-hidden';
      tapzones.setAttribute('aria-hidden', 'true');
      tapzones.setAttribute('data-noncommentable', '');
      const tzBack = document.createElement('div');
      tzBack.className = 'tapzone tapzone--back';
      const tzMid = document.createElement('div');
      tzMid.className = 'tapzone tapzone--mid';
      tzMid.style.pointerEvents = 'none';
      const tzFwd = document.createElement('div');
      tzFwd.className = 'tapzone tapzone--fwd';
      tzBack.addEventListener('click', this._onTapBack);
      tzFwd.addEventListener('click', this._onTapForward);
      tapzones.append(tzBack, tzMid, tzFwd);

      // Overlay: compact, solid black, with clickable controls.
      const overlay = document.createElement('div');
      overlay.className = 'overlay export-hidden';
      overlay.setAttribute('role', 'toolbar');
      overlay.setAttribute('aria-label', 'Deck controls');
      overlay.setAttribute('data-noncommentable', '');
      overlay.innerHTML = `
        <button class="btn prev" type="button" aria-label="Previous slide" title="Previous (←)">
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 3L5 8l5 5"/></svg>
        </button>
        <span class="count" aria-live="polite"><span class="current">1</span><span class="sep">/</span><span class="total">1</span></span>
        <button class="btn next" type="button" aria-label="Next slide" title="Next (→)">
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3l5 5-5 5"/></svg>
        </button>
        <span class="divider"></span>
        <button class="btn reset" type="button" aria-label="Reset to first slide" title="Reset (R)">Reset<span class="kbd">R</span></button>
      `;

      overlay.querySelector('.prev').addEventListener('click', () => this._advance(-1, 'click'));
      overlay.querySelector('.next').addEventListener('click', () => this._advance(1, 'click'));
      overlay.querySelector('.reset').addEventListener('click', () => this._go(0, 'click'));

      // Thumbnail rail + context menu. Thumbnails are populated in
      // _renderRail() after _collectSlides().
      const rail = document.createElement('div');
      rail.className = 'rail export-hidden';
      rail.setAttribute('data-noncommentable', '');
      rail.style.setProperty('--deck-aspect', this.designWidth + '/' + this.designHeight);
      // Edge auto-scroll while dragging a thumb near the rail's top/bottom
      // so off-screen drop targets are reachable. Native dragover fires
      // continuously while the pointer is stationary, so a per-event nudge
      // (ramped by edge proximity) is enough — no rAF loop needed.
      rail.addEventListener('dragover', (e) => {
        if (this._dragFrom == null) return;
        const r = rail.getBoundingClientRect();
        const EDGE = 40;
        const dt = e.clientY - r.top;
        const db = r.bottom - e.clientY;
        if (dt < EDGE) rail.scrollTop -= Math.ceil((EDGE - dt) / 3);
        else if (db < EDGE) rail.scrollTop += Math.ceil((EDGE - db) / 3);
      });

      const menu = document.createElement('div');
      menu.className = 'ctxmenu export-hidden';
      menu.setAttribute('data-noncommentable', '');
      menu.innerHTML = `
        <button type="button" data-act="skip">Skip slide</button>
        <button type="button" data-act="up">Move up</button>
        <button type="button" data-act="down">Move down</button>
        <hr>
        <button type="button" data-act="delete">Delete slide</button>
      `;
      menu.addEventListener('click', (e) => {
        const act = e.target && e.target.getAttribute && e.target.getAttribute('data-act');
        if (!act) return;
        const i = this._menuIndex;
        this._closeMenu();
        if (act === 'skip') this._toggleSkip(i);
        else if (act === 'up') this._moveSlide(i, i - 1);
        else if (act === 'down') this._moveSlide(i, i + 1);
        else if (act === 'delete') this._openConfirm(i);
      });
      menu.addEventListener('contextmenu', (e) => e.preventDefault());

      // Rail resize handle — drag to set --deck-rail-w, persisted to
      // localStorage so the width survives reloads.
      const resize = document.createElement('div');
      resize.className = 'rail-resize export-hidden';
      resize.setAttribute('data-noncommentable', '');
      resize.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        resize.setPointerCapture(e.pointerId);
        resize.setAttribute('data-dragging', '');
        const move = (ev) => this._setRailWidth(ev.clientX);
        const up = () => {
          resize.removeEventListener('pointermove', move);
          resize.removeEventListener('pointerup', up);
          resize.removeEventListener('pointercancel', up);
          resize.removeAttribute('data-dragging');
          try { localStorage.setItem('deck-stage.railWidth', String(this._railPx)); } catch (err) {}
        };
        resize.addEventListener('pointermove', move);
        resize.addEventListener('pointerup', up);
        resize.addEventListener('pointercancel', up);
      });

      // Delete-confirm dialog — mirrors the SPA's ConfirmDialog layout.
      const confirm = document.createElement('div');
      confirm.className = 'confirm-backdrop export-hidden';
      confirm.setAttribute('data-noncommentable', '');
      confirm.innerHTML = `
        <div class="confirm" role="dialog" aria-modal="true">
          <div class="body">
            <div class="title">Delete slide?</div>
            <div class="msg">This slide will be removed from the deck.</div>
          </div>
          <div class="footer">
            <button type="button" class="cancel">Cancel</button>
            <button type="button" class="danger">Delete</button>
          </div>
        </div>
      `;
      confirm.addEventListener('click', (e) => {
        if (e.target === confirm) this._closeConfirm();
      });
      confirm.querySelector('.cancel').addEventListener('click', () => this._closeConfirm());
      confirm.querySelector('.danger').addEventListener('click', () => {
        const i = this._confirmIndex;
        this._closeConfirm();
        this._deleteSlide(i);
      });

      this._root.append(style, rail, resize, stage, tapzones, overlay, menu, confirm);
      this._canvas = canvas;
      this._slot = slot;
      this._overlay = overlay;
      this._tapzones = tapzones;
      this._rail = rail;
      this._resize = resize;
      this._menu = menu;
      this._confirm = confirm;
      this._countEl = overlay.querySelector('.current');
      this._totalEl = overlay.querySelector('.total');

      // Restore persisted rail width.
      let rw = 188;
      try {
        const s = localStorage.getItem('deck-stage.railWidth');
        if (s) rw = parseInt(s, 10) || rw;
      } catch (err) {}
      this._setRailWidth(rw);
      this._syncRailHidden();
    }

    _setRailWidth(px) {
      const w = Math.max(120, Math.min(360, Math.round(px)));
      this._railPx = w;
      this.style.setProperty('--deck-rail-w', w + 'px');
      this._fit();
      // _scaleThumbs forces a sync layout (frame.offsetWidth) then writes
      // N transforms. During a resize drag this runs per-pointermove;
      // coalesce to one per frame.
      if (!this._scaleRaf) {
        this._scaleRaf = requestAnimationFrame(() => {
          this._scaleRaf = null;
          this._scaleThumbs();
        });
      }
    }

    /** @page must live in the document stylesheet — it's a no-op inside
     *  shadow DOM. Inject/update a single <head> style tag so the print
     *  sheet matches the design size and Save-as-PDF yields one slide per
     *  page with no margins. */
    _syncPrintPageRule() {
      const id = 'deck-stage-print-page';
      let tag = document.getElementById(id);
      if (!tag) {
        tag = document.createElement('style');
        tag.id = id;
        document.head.appendChild(tag);
      }
      tag.textContent =
        '@page { size: ' + this.designWidth + 'px ' + this.designHeight + 'px; margin: 0; } ' +
        '@media print { html, body { margin: 0 !important; padding: 0 !important; background: none !important; overflow: visible !important; height: auto !important; } ' +
        '* { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }';
    }

    _onSlotChange() {
      // Rail mutations (delete/move) already reconcile synchronously and
      // emit slidechange with reason 'api'; skip the async slotchange that
      // would otherwise re-broadcast with reason 'init'.
      if (this._squelchSlotChange) { this._squelchSlotChange = false; return; }
      this._collectSlides();
      this._restoreIndex();
      this._applyIndex({ showOverlay: false, broadcast: true, reason: 'init' });
      this._fit();
    }

    _collectSlides() {
      const assigned = this._slot.assignedElements({ flatten: true });
      this._slides = assigned.filter((el) => {
        // Skip template/style/script nodes even if someone slots them.
        const tag = el.tagName;
        return tag !== 'TEMPLATE' && tag !== 'SCRIPT' && tag !== 'STYLE';
      });
      this._slideSet = new Set(this._slides);

      this._slides.forEach((slide, i) => {
        const n = i + 1;
        // Determine a label for comment flow: prefer explicit data-label,
        // then an existing data-screen-label, then first heading, else "Slide".
        let label = slide.getAttribute('data-label');
        if (!label) {
          const existing = slide.getAttribute('data-screen-label');
          if (existing) {
            // Strip any leading number the author may have included.
            label = existing.replace(/^\s*\d+\s*/, '').trim() || existing;
          }
        }
        if (!label) {
          const h = slide.querySelector('h1, h2, h3, [data-title]');
          if (h) label = (h.textContent || '').trim().slice(0, 40);
        }
        if (!label) label = 'Slide';
        slide.setAttribute('data-screen-label', `${pad2(n)} ${label}`);

        // Validation attribute for comment flow / auto-checks.
        if (!slide.hasAttribute('data-om-validate')) {
          slide.setAttribute('data-om-validate', VALIDATE_ATTR);
        }

        slide.setAttribute('data-deck-slide', String(i));
      });

      if (this._totalEl) this._totalEl.textContent = String(this._slides.length || 1);
      if (this._index >= this._slides.length) this._index = Math.max(0, this._slides.length - 1);
      this._markLastVisible();
      this._renderRail();
    }

    /** Tag the last non-skipped slide so print CSS can drop its
     *  break-after (see the @media print comment above — :last-child
     *  alone matches a hidden skipped slide). */
    _markLastVisible() {
      let last = null;
      this._slides.forEach((s) => {
        s.removeAttribute('data-deck-last-visible');
        if (!s.hasAttribute('data-deck-skip')) last = s;
      });
      if (last) last.setAttribute('data-deck-last-visible', '');
    }

    _loadNotes() {
      const tag = document.getElementById('speaker-notes');
      if (!tag) { this._notes = []; return; }
      try {
        const parsed = JSON.parse(tag.textContent || '[]');
        if (Array.isArray(parsed)) this._notes = parsed;
      } catch (e) {
        console.warn('[deck-stage] Failed to parse #speaker-notes JSON:', e);
        this._notes = [];
      }
    }

    _restoreIndex() {
      // The host's ?slide= param is delivered as a #<int> hash (1-indexed) on
      // the iframe src. No hash → slide 1; the deck itself keeps no position
      // state across loads.
      // A framing page that also seeds a review sends both in one fragment,
      // #review=…&slide=N, so slide=N is read as well as the bare #N.
      const hash = location.hash || '';
      const h = hash.match(/^#(\d+)$/) || hash.match(/[#&]slide=(\d+)(?:&|$)/);
      if (h) {
        const n = parseInt(h[1], 10) - 1;
        if (n >= 0 && n < this._slides.length) this._index = n;
      }
    }

    _applyIndex({ showOverlay = true, broadcast = true, reason = 'init' } = {}) {
      if (!this._slides.length) return;
      const prev = this._prevIndex == null ? -1 : this._prevIndex;
      const curr = this._index;
      // Keep the iframe's own hash in sync so an in-iframe location.reload()
      // (reload banner path in viewer-handle.ts) lands on the current slide,
      // not the stale deep-link hash from initial load.
      try { history.replaceState(null, '', '#' + (curr + 1)); } catch (e) {}
      this._slides.forEach((s, i) => {
        if (i === curr) s.setAttribute('data-deck-active', '');
        else s.removeAttribute('data-deck-active');
      });
      if (this._countEl) this._countEl.textContent = String(curr + 1);
      // Follow-scroll on every navigation (init deep-link, keyboard, click,
      // tap, external goTo) — the only time we *don't* want the rail to
      // track current is after a rail-internal mutation, where _renderRail
      // has already restored the user's scroll position and yanking back to
      // current would undo it.
      this._syncRail(reason !== 'mutation');

      if (broadcast) {
        // (1) Legacy: host-window postMessage for speaker-notes renderers.
        try { window.postMessage({ slideIndexChanged: curr, deckTotal: this._slides.length, deckSkipped: this._skippedIndices() }, '*'); } catch (e) {}
        // (1b) The framing page, so it can keep the slide in its own address:
        //      a reload or a shared link then lands on this slide. A sandboxed
        //      frame can reach its parent only this way.
        if (window.parent !== window) {
          try { window.parent.postMessage({ type: 'deck-slide', slide: curr + 1 }, '*'); } catch (e) {}
        }

        // (2) In-page CustomEvent on the <deck-stage> element itself.
        //     Bubbles and composes out of shadow DOM so slide code can listen:
        //       document.querySelector('deck-stage').addEventListener('slidechange', e => {
        //         e.detail.index, e.detail.previousIndex, e.detail.total, e.detail.slide, e.detail.reason
        //       });
        const detail = {
          index: curr,
          previousIndex: prev,
          total: this._slides.length,
          slide: this._slides[curr] || null,
          previousSlide: prev >= 0 ? (this._slides[prev] || null) : null,
          reason: reason, // 'init' | 'keyboard' | 'click' | 'tap' | 'api'
        };
        this.dispatchEvent(new CustomEvent('slidechange', {
          detail,
          bubbles: true,
          composed: true,
        }));
      }

      this._prevIndex = curr;
      if (showOverlay) this._flashOverlay();
    }

    _flashOverlay() {
      // Host posts __omelette_presenting while in fullscreen/tab presentation
      // mode — suppress the nav footer entirely (both hover and slide-change
      // flash) so the audience sees clean slides.
      if (!this._overlay || this._presenting) return;
      this._overlay.setAttribute('data-visible', '');
      if (this._hideTimer) clearTimeout(this._hideTimer);
      this._hideTimer = setTimeout(() => {
        this._overlay.removeAttribute('data-visible');
      }, OVERLAY_HIDE_MS);
    }

    _railWidth() {
      // State-based, no offsetWidth: the first _fit() can run before the
      // rail has had layout on some load paths, and a 0 there paints the
      // slide full-width for one frame before the post-slotchange _fit()
      // corrects it.
      if (!this._railEnabled || !this._railVisible || this.hasAttribute('no-rail')
          || this.hasAttribute('noscale') || this._presenting) return 0;
      return this._railPx || 0;
    }

    _fit() {
      if (!this._canvas) return;
      const stage = this._canvas.parentElement;
      // PPTX export sets noscale so the DOM capture sees authored-size
      // geometry — the scaled canvas is in shadow DOM, so the exporter's
      // resetTransformSelector can't reach .canvas.style.transform directly.
      if (this.hasAttribute('noscale')) {
        this._canvas.style.transform = 'none';
        if (stage) stage.style.left = '0';
        if (this._overlay) this._overlay.style.marginLeft = '0';
        if (this._tapzones) this._tapzones.style.left = '0';
        return;
      }
      const rw = this._railWidth();
      // Space a review panel holds on the right or along the bottom (the
      // speaker-notes panel in deck-comments.js). The slide shrinks to fit
      // what is left, keeping its aspect ratio. Print ignores it: .stage is
      // static there and the canvas transform is forced to none.
      const res = this._presenting ? { right: 0, bottom: 0 } : (this._reserve || { right: 0, bottom: 0 });
      if (stage) {
        stage.style.left = rw + 'px';
        stage.style.right = res.right + 'px';
        stage.style.bottom = res.bottom + 'px';
      }
      // Overlay is centred on the viewport via left:50% + translate(-50%);
      // marginLeft shifts the centre by rw/2 so it lands in the middle of
      // the [rw, innerWidth] stage region. Tapzones just inset from rw.
      if (this._overlay) {
        this._overlay.style.marginLeft = ((rw - res.right) / 2) + 'px';
        this._overlay.style.marginBottom = res.bottom + 'px';
      }
      if (this._tapzones) {
        this._tapzones.style.left = rw + 'px';
        this._tapzones.style.right = res.right + 'px';
        this._tapzones.style.bottom = res.bottom + 'px';
      }
      const vw = Math.max(1, window.innerWidth - rw - res.right);
      const vh = Math.max(1, window.innerHeight - res.bottom);
      const s = Math.min(vw / this.designWidth, vh / this.designHeight);
      this._canvas.style.transform = `scale(${s})`;
    }

    /* Reserve screen space for a panel docked to the right or bottom edge,
       in CSS pixels. Called by deck-comments.js when the notes panel opens,
       moves or is dragged; setReserve() with no argument gives it all back. */
    setReserve(r) {
      r = r || {};
      this._reserve = { right: Math.max(0, +r.right || 0), bottom: Math.max(0, +r.bottom || 0) };
      this._fit();
    }

    _onResize() { this._fit(); }

    _onMouseMove() {
      // Keep overlay visible while mouse moves; hide after idle.
      this._flashOverlay();
    }

    _onMessage(e) {
      const d = e.data;
      if (d && typeof d.__omelette_presenting === 'boolean') {
        this._presenting = d.__omelette_presenting;
        if (this._presenting && this._overlay) {
          this._overlay.removeAttribute('data-visible');
          if (this._hideTimer) clearTimeout(this._hideTimer);
        }
        this._syncRailHidden();
        this._closeMenu();
        this._closeConfirm();
        this._fit();
        this._scaleThumbs();
      }
      // Per-viewer show/hide, driven by the TweaksPanel's auto-injected
      // "Thumbnail rail" toggle (or any author script). Independent of
      // whether the Tweaks panel itself is open — closing the panel
      // doesn't change rail visibility. Persists alongside rail width.
      if (d && d.type === '__deck_rail_visible' && typeof d.on === 'boolean') {
        if (d.on === this._railVisible) return;
        this._railVisible = d.on;
        try { localStorage.setItem('deck-stage.railVisible', d.on ? '1' : '0'); } catch (e) {}
        // Arm the transition, commit it, then flip state — otherwise the
        // browser coalesces both writes and nothing animates on show.
        this.setAttribute('data-rail-anim', '');
        void (this._rail && this._rail.offsetHeight);
        this._syncRailHidden();
        this._fit();
        this._scaleThumbs();
        clearTimeout(this._railAnimTimer);
        this._railAnimTimer = setTimeout(() => this.removeAttribute('data-rail-anim'), 220);
      }
      if (d && d.type === '__omelette_rail_enabled') this._enableRail();
    }

    _syncRailHidden() {
      if (!this._rail) return;
      // data-presenting is the hard hide (display:none) for flag-off and
      // presentation mode — instant, no transition. data-user-hidden is
      // the soft hide (translateX(-100%)) for the viewer's rail toggle,
      // so show/hide slides under :host([data-rail-anim]).
      const hard = !this._railEnabled || this._presenting;
      if (hard) this._rail.setAttribute('data-presenting', '');
      else this._rail.removeAttribute('data-presenting');
      if (!this._railVisible) this._rail.setAttribute('data-user-hidden', '');
      else this._rail.removeAttribute('data-user-hidden');
      // translateX hide leaves thumbs (tabIndex=0) in the tab order —
      // inert keeps them unfocusable while the rail is off-screen.
      this._rail.inert = hard || !this._railVisible;
    }

    _onTapBack(e) {
      e.preventDefault();
      this._advance(-1, 'tap');
    }

    _onTapForward(e) {
      e.preventDefault();
      this._advance(1, 'tap');
    }

    _onKey(e) {
      // Ignore when the user is typing.
      const t = e.target;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      // Confirm dialog swallows nav keys while open; Escape cancels. Enter
      // is left to the focused button's native activation so Tab→Cancel
      // →Enter activates Cancel, not the window-level confirm path.
      if (this._confirm && this._confirm.hasAttribute('data-open')) {
        if (e.key === 'Escape') { this._closeConfirm(); e.preventDefault(); }
        return;
      }
      if (e.key === 'Escape' && this._menu && this._menu.hasAttribute('data-open')) {
        this._closeMenu();
        e.preventDefault();
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      const key = e.key;
      let handled = true;

      if (key === 'ArrowRight' || key === 'PageDown' || key === ' ' || key === 'Spacebar') {
        this._advance(1, 'keyboard');
      } else if (key === 'ArrowLeft' || key === 'PageUp') {
        this._advance(-1, 'keyboard');
      } else if (key === 'Home') {
        this._go(0, 'keyboard');
      } else if (key === 'End') {
        this._go(this._slides.length - 1, 'keyboard');
      } else if (key === 'r' || key === 'R') {
        this._go(0, 'keyboard');
      } else if (/^[0-9]$/.test(key)) {
        // 1..9 jump to that slide; 0 jumps to 10.
        const n = key === '0' ? 9 : parseInt(key, 10) - 1;
        if (n < this._slides.length) this._go(n, 'keyboard');
      } else {
        handled = false;
      }

      if (handled) {
        e.preventDefault();
        this._flashOverlay();
      }
    }

    _go(i, reason = 'api') {
      if (!this._slides.length) return;
      const clamped = Math.max(0, Math.min(this._slides.length - 1, i));
      if (clamped === this._index) {
        this._flashOverlay();
        return;
      }
      this._index = clamped;
      this._applyIndex({ showOverlay: true, broadcast: true, reason });
    }

    /** Step forward/back skipping any slide marked data-deck-skip. Falls
     *  back to _go's clamp-at-ends behaviour (flash overlay) when there's
     *  nothing further in that direction. */
    /** What one click in direction dir would do, without doing it. The one
     *  calculation behind _advance and the presenter preview, so a preview can
     *  never disagree with the click. Returns
     *    { kind: 'reveal', els }   a group of data-build elements toggles, or
     *    { kind: 'slide', index }  the deck moves to another slide, or
     *    { kind: 'none' }          nothing further that way.
     *  data-build="<key>": every build sharing the key arrives on one click.
     *  A build with no key is its own group. */
    _plan(dir) {
      if (!this._slides.length) return { kind: 'none' };
      const cur = this._slides[this._index];
      const steps = cur ? [...cur.querySelectorAll('[data-build]')] : [];
      if (steps.length && !document.documentElement.hasAttribute('data-builds-all')) {
        const group = (el) => {
          const k = el.getAttribute('data-build');
          return k ? steps.filter((s) => s.getAttribute('data-build') === k) : [el];
        };
        if (dir > 0) {
          const nxt = steps.find((el) => !el.hasAttribute('data-built'));
          if (nxt) return { kind: 'reveal', els: group(nxt) };
        } else {
          const shown = steps.filter((el) => el.hasAttribute('data-built'));
          if (shown.length) return { kind: 'reveal', els: group(shown[shown.length - 1]) };
        }
      }
      let i = this._index + dir;
      // data-deck-pass: a slide the review layer hides while presenting. Passed
      // over here rather than landed on and left, so a push goes straight to the
      // next visible slide instead of sliding the hidden one through.
      while (i >= 0 && i < this._slides.length &&
             (this._slides[i].hasAttribute('data-deck-skip') || this._slides[i].hasAttribute('data-deck-pass'))) {
        i += dir;
      }
      return i < 0 || i >= this._slides.length ? { kind: 'none' } : { kind: 'slide', index: i };
    }

    _advance(dir, reason) {
      if (!this._slides.length) return;
      const cur = this._slides[this._index];
      // PowerPoint's rule: a click lands everything still playing on this slide
      // at its end state before the click does anything else, so a presenter
      // who runs ahead never waits for an earlier animation to catch up.
      // Endless loops (data-ambient) are left running: they have no end state.
      if (cur && cur.getAnimations) {
        cur.getAnimations({ subtree: true }).forEach((a) => {
          if (a.effect && a.effect.getComputedTiming().endTime !== Infinity) a.finish();
        });
      }
      const plan = this._plan(dir);
      if (plan.kind === 'reveal') {
        plan.els.forEach((el) => {
          if (dir > 0) el.setAttribute('data-built', ''); else el.removeAttribute('data-built');
        });
        return;
      }
      if (plan.kind === 'none') { this._flashOverlay(); return; }
      // Arriving forward shows no builds yet; arriving backward shows them all.
      this._slides[plan.index].querySelectorAll('[data-build]').forEach((el) => {
        if (dir > 0) el.removeAttribute('data-built'); else el.setAttribute('data-built', '');
      });
      this._go(plan.index, reason);
    }

    // ── Thumbnail rail ────────────────────────────────────────────────────
    //
    // Thumbs are keyed by slide element and reused across _renderRail()
    // calls, so a reorder/delete is an O(changed) DOM shuffle instead of an
    // O(N) teardown-and-re-clone. Each thumb starts as a lightweight shell
    // (num + empty frame); the clone is materialized lazily by an
    // IntersectionObserver when the frame scrolls into (or near) view, so
    // only visible-ish slides pay the clone + image-decode cost.

    _renderRail() {
      if (!this._rail || !this._railEnabled) { this._thumbs = []; return; }
      // FLIP: record each *materialized* thumb's top before the reconcile.
      // Off-screen (non-materialized) thumbs don't need the animation and
      // skipping their getBoundingClientRect saves a forced layout per
      // off-screen thumb on large decks.
      const prevTops = new Map();
      (this._thumbs || []).forEach(({ thumb, slide, host }) => {
        if (host) prevTops.set(slide, thumb.getBoundingClientRect().top);
      });
      const st = this._rail.scrollTop;

      // Reconcile: reuse thumbs that already exist for a slide, create
      // shells for new slides, drop thumbs for removed slides.
      const bySlide = new Map();
      (this._thumbs || []).forEach((t) => bySlide.set(t.slide, t));
      const next = [];
      this._slides.forEach((slide) => {
        let t = bySlide.get(slide);
        if (t) bySlide.delete(slide);
        else t = this._makeThumb(slide);
        next.push(t);
      });
      // Orphans — slides removed since last render.
      bySlide.forEach((t) => {
        if (this._railObserver) this._railObserver.unobserve(t.frame);
        t.thumb.remove();
      });
      // Put thumbs into document order to match _slides. insertBefore on
      // an already-correctly-placed node is a no-op, so this is cheap
      // when nothing moved.
      next.forEach((t, i) => {
        const want = t.thumb;
        const at = this._rail.children[i];
        if (at !== want) this._rail.insertBefore(want, at || null);
        t.i = i;
        t.num.textContent = String(i + 1);
        if (t.slide.hasAttribute('data-deck-skip')) t.thumb.setAttribute('data-skip', '');
        else t.thumb.removeAttribute('data-skip');
      });
      this._thumbs = next;

      this._rail.scrollTop = st;
      if (prevTops.size) {
        const moved = [];
        this._thumbs.forEach(({ thumb, slide }) => {
          const old = prevTops.get(slide);
          if (old == null) return;
          const dy = old - thumb.getBoundingClientRect().top;
          if (Math.abs(dy) < 1) return;
          thumb.style.transition = 'none';
          thumb.style.transform = `translateY(${dy}px)`;
          moved.push(thumb);
        });
        if (moved.length) {
          // Commit the inverted positions before flipping the transition
          // on — otherwise the browser coalesces both style writes and
          // nothing animates.
          void this._rail.offsetHeight;
          moved.forEach((t) => {
            t.style.transition = 'transform 180ms cubic-bezier(.2,.7,.3,1)';
            t.style.transform = '';
          });
          setTimeout(() => moved.forEach((t) => { t.style.transition = ''; }), 220);
        }
      }
      requestAnimationFrame(() => this._scaleThumbs());
      this._syncRail(false);
    }

    /** Create a lightweight thumb shell for one slide. The clone is
     *  materialized later by the IntersectionObserver. Event handlers
     *  look up the thumb's *current* index (via _thumbs.indexOf) so the
     *  same element can be reused across reorders. */
    _makeThumb(slide) {
      const thumb = document.createElement('div');
      thumb.className = 'thumb';
      thumb.tabIndex = 0;
      const num = document.createElement('div');
      num.className = 'num';
      const frame = document.createElement('div');
      frame.className = 'frame';
      thumb.append(num, frame);

      const entry = { thumb, num, frame, slide, clone: null, host: null, i: -1 };
      // entry.i is refreshed on every _renderRail reconcile pass, so
      // handlers read the thumb's current position without an O(N) scan.
      const idx = () => entry.i;

      thumb.addEventListener('click', () => this._go(idx(), 'click'));
      // ↑/↓ step through the rail when a thumb has focus. _go clamps at the
      // ends and _applyIndex→_syncRail scrolls the new current thumb into
      // view; we move focus to it (preventScroll — _syncRail already
      // scrolled) so a held key walks the whole list. stopPropagation keeps
      // this out of the window-level _onKey nav handler.
      thumb.addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        e.preventDefault();
        e.stopPropagation();
        this._go(idx() + (e.key === 'ArrowDown' ? 1 : -1), 'keyboard');
        const cur = this._thumbs && this._thumbs[this._index];
        if (cur) cur.thumb.focus({ preventScroll: true });
      });
      thumb.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        this._openMenu(idx(), e.clientX, e.clientY);
      });
      thumb.draggable = true;
      thumb.addEventListener('dragstart', (e) => {
        this._dragFrom = idx();
        thumb.setAttribute('data-dragging', '');
        e.dataTransfer.effectAllowed = 'move';
        try { e.dataTransfer.setData('text/plain', String(this._dragFrom)); } catch (err) {}
      });
      thumb.addEventListener('dragend', () => {
        thumb.removeAttribute('data-dragging');
        this._clearDrop();
        this._dragFrom = null;
      });
      thumb.addEventListener('dragover', (e) => {
        if (this._dragFrom == null) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        const r = thumb.getBoundingClientRect();
        this._setDrop(idx(), e.clientY < r.top + r.height / 2 ? 'before' : 'after');
      });
      thumb.addEventListener('drop', (e) => {
        if (this._dragFrom == null) return;
        e.preventDefault();
        const i = idx();
        const r = thumb.getBoundingClientRect();
        let to = e.clientY >= r.top + r.height / 2 ? i + 1 : i;
        if (this._dragFrom < to) to--;
        const from = this._dragFrom;
        this._clearDrop();
        this._dragFrom = null;
        if (to !== from) this._moveSlide(from, to);
      });

      if (this._railObserver) this._railObserver.observe(frame);
      frame.__deckThumb = entry;
      return entry;
    }

    /** Lazily build the clone for a thumb that has scrolled into view. */
    _materialize(entry) {
      if (entry.host) return;
      const dw = this.designWidth, dh = this.designHeight;
      let clone = entry.slide.cloneNode(true);
      clone.removeAttribute('id');
      clone.removeAttribute('data-deck-active');
      clone.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));
      // Neuter heavy media; replace <video> with its poster so the box
      // keeps a visual. <iframe>/<audio> become empty placeholders.
      clone.querySelectorAll('iframe, audio, object, embed').forEach((el) => {
        el.removeAttribute('src');
        el.removeAttribute('srcdoc');
        el.removeAttribute('data');
        el.innerHTML = '';
      });
      clone.querySelectorAll('video').forEach((el) => {
        if (!el.poster) { el.removeAttribute('src'); el.innerHTML = ''; return; }
        const img = document.createElement('img');
        img.src = el.poster;
        img.alt = '';
        img.style.cssText = el.style.cssText + ';object-fit:cover;width:100%;height:100%;';
        img.className = el.className;
        el.replaceWith(img);
      });
      // Images: defer decode and let the browser pick the smallest
      // srcset candidate for the ~140px thumb. Same-URL clones reuse the
      // slide's decoded bitmap (URL-keyed cache), so the remaining cost
      // is paint/composite — lazy+async keeps that off the main thread.
      clone.querySelectorAll('img').forEach((el) => {
        el.loading = 'lazy';
        el.decoding = 'async';
        if (el.srcset) el.sizes = (this._railPx || 188) + 'px';
      });
      // Custom elements inside the slide would have their
      // connectedCallback fire when the clone is appended. Replace them
      // with inert boxes so a component-heavy deck doesn't run N copies
      // of each component's mount logic in the rail. Children are
      // preserved so layout-wrapper elements (<my-column><h2>…</h2>)
      // still show their authored content; the querySelectorAll NodeList
      // is static, so nested custom elements in the moved subtree are
      // still visited on later iterations.
      const neuter = (el) => {
        const box = document.createElement('div');
        box.style.cssText = (el.getAttribute('style') || '') +
          ';background:rgba(0,0,0,0.06);border:1px dashed rgba(0,0,0,0.15);';
        box.className = el.className;
        // Preserve theming/i18n hooks so [data-*] / :lang() / [dir]
        // descendant selectors still match the neutered root.
        for (const a of el.attributes) {
          const n = a.name;
          if (n.startsWith('data-') || n.startsWith('aria-') ||
              n === 'lang' || n === 'dir' || n === 'role' || n === 'title') {
            box.setAttribute(n, a.value);
          }
        }
        while (el.firstChild) box.appendChild(el.firstChild);
        return box;
      };
      // querySelectorAll('*') returns descendants only — a custom-element
      // slide root (<my-slide>…</my-slide>) would slip through and upgrade
      // on append. Swap the root first.
      if (clone.tagName.includes('-')) clone = neuter(clone);
      clone.querySelectorAll('*').forEach((el) => {
        if (el.tagName.includes('-')) el.replaceWith(neuter(el));
      });
      clone.style.cssText += ';position:absolute;top:0;left:0;transform-origin:0 0;' +
        'pointer-events:none;width:' + dw + 'px;height:' + dh + 'px;' +
        'box-sizing:border-box;overflow:hidden;visibility:visible;opacity:1;';
      const host = document.createElement('div');
      host.style.cssText = 'position:absolute;inset:0;';
      this._syncThumbHostAttrs(host);
      const sr = host.attachShadow({ mode: 'open' });
      if (this._adoptedSheet) sr.adoptedStyleSheets = [this._adoptedSheet];
      else {
        const st = document.createElement('style');
        st.textContent = this._authorCss || '';
        sr.appendChild(st);
      }
      sr.appendChild(clone);
      entry.frame.appendChild(host);
      entry.host = host;
      entry.clone = clone;
      if (this._thumbScale) clone.style.transform = 'scale(' + this._thumbScale + ')';
      // Once materialized the IO callback is a no-op early-return —
      // unobserve so scroll doesn't keep firing it.
      if (this._railObserver) this._railObserver.unobserve(entry.frame);
    }

    /** Re-clone a single thumb (live-update path). No-op if the thumb
     *  hasn't been materialized yet — it'll pick up current content when
     *  it scrolls into view. */
    _refreshThumb(slide) {
      const entry = (this._thumbs || []).find((t) => t.slide === slide);
      if (!entry || !entry.host) return;
      entry.host.remove();
      entry.host = entry.clone = null;
      this._materialize(entry);
    }

    _scaleThumbs() {
      if (!this._thumbs || !this._thumbs.length) return;
      // Every frame is the same width; if it reads 0 the rail is
      // display:none (noscale / no-rail / presenting / print) — leave the
      // clones as-is and re-run when the rail is revealed.
      const fw = this._thumbs[0].frame.offsetWidth;
      if (!fw) return;
      this._thumbScale = fw / this.designWidth;
      this._thumbs.forEach(({ clone }) => {
        if (clone) clone.style.transform = 'scale(' + this._thumbScale + ')';
      });
    }

    _setDrop(i, where) {
      // dragover fires at pointer-event rate; touch only the previous
      // and new target rather than sweeping all N thumbs.
      const t = this._thumbs && this._thumbs[i];
      if (this._dropOn && this._dropOn !== t) {
        this._dropOn.thumb.removeAttribute('data-drop');
      }
      if (t) t.thumb.setAttribute('data-drop', where);
      this._dropOn = t || null;
    }

    _clearDrop() {
      if (this._dropOn) this._dropOn.thumb.removeAttribute('data-drop');
      this._dropOn = null;
    }

    _syncRail(follow) {
      if (!this._thumbs) return;
      this._thumbs.forEach(({ thumb }, i) => {
        if (i === this._index) {
          thumb.setAttribute('data-current', '');
          if (follow && typeof thumb.scrollIntoView === 'function') {
            thumb.scrollIntoView({ block: 'nearest' });
          }
        } else {
          thumb.removeAttribute('data-current');
        }
      });
    }

    _openMenu(i, x, y) {
      if (!this._menu) return;
      this._menuIndex = i;
      const slide = this._slides[i];
      const skip = slide && slide.hasAttribute('data-deck-skip');
      this._menu.querySelector('[data-act="skip"]').textContent = skip ? 'Unskip slide' : 'Skip slide';
      this._menu.querySelector('[data-act="up"]').disabled = i <= 0;
      this._menu.querySelector('[data-act="down"]').disabled = i >= this._slides.length - 1;
      this._menu.querySelector('[data-act="delete"]').disabled = this._slides.length <= 1;
      // Place, then clamp to viewport after it's measurable.
      this._menu.style.left = x + 'px';
      this._menu.style.top = y + 'px';
      this._menu.setAttribute('data-open', '');
      const r = this._menu.getBoundingClientRect();
      const nx = Math.min(x, window.innerWidth - r.width - 4);
      const ny = Math.min(y, window.innerHeight - r.height - 4);
      this._menu.style.left = Math.max(4, nx) + 'px';
      this._menu.style.top = Math.max(4, ny) + 'px';
    }

    _closeMenu() {
      if (this._menu) this._menu.removeAttribute('data-open');
      this._menuIndex = -1;
    }

    _openConfirm(i) {
      if (!this._confirm) return;
      this._confirmIndex = i;
      this._confirm.querySelector('.title').textContent = 'Delete slide ' + (i + 1) + '?';
      this._confirm.setAttribute('data-open', '');
      const btn = this._confirm.querySelector('.danger');
      if (btn && btn.focus) btn.focus();
    }

    _closeConfirm() {
      if (this._confirm) this._confirm.removeAttribute('data-open');
      this._confirmIndex = -1;
    }

    _emitDeckChange(detail) {
      this.dispatchEvent(new CustomEvent('deckchange', {
        detail, bubbles: true, composed: true,
      }));
    }

    _deleteSlide(i) {
      const slide = this._slides[i];
      if (!slide || this._slides.length <= 1) return;
      const wasCurrent = i === this._index;
      if (i < this._index || (wasCurrent && i === this._slides.length - 1)) this._index--;
      this._squelchSlotChange = true;
      slide.remove();
      this._emitDeckChange({ action: 'delete', from: i, slide });
      this._collectSlides();
      this._applyIndex({ showOverlay: true, broadcast: true, reason: 'mutation' });
    }

    _toggleSkip(i) {
      const slide = this._slides[i];
      if (!slide) return;
      const on = !slide.hasAttribute('data-deck-skip');
      if (on) slide.setAttribute('data-deck-skip', '');
      else slide.removeAttribute('data-deck-skip');
      if (this._thumbs && this._thumbs[i]) {
        if (on) this._thumbs[i].thumb.setAttribute('data-skip', '');
        else this._thumbs[i].thumb.removeAttribute('data-skip');
      }
      this._markLastVisible();
      this._emitDeckChange({ action: on ? 'skip' : 'unskip', from: i, slide });
      // Re-broadcast so the presenter popup's prev/next thumbnails re-pick
      // the nearest non-skipped slide without waiting for a nav event.
      try { window.postMessage({ slideIndexChanged: this._index, deckTotal: this._slides.length, deckSkipped: this._skippedIndices() }, '*'); } catch (e) {}
    }

    _skippedIndices() {
      const out = [];
      for (let i = 0; i < this._slides.length; i++) {
        if (this._slides[i].hasAttribute('data-deck-skip')) out.push(i);
      }
      return out;
    }

    _moveSlide(i, j) {
      if (j < 0 || j >= this._slides.length || j === i) return;
      const slide = this._slides[i];
      const ref = j < i ? this._slides[j] : this._slides[j].nextSibling;
      // Track the active slide across the reorder so the same content
      // stays on screen.
      const cur = this._index;
      if (cur === i) this._index = j;
      else if (i < cur && j >= cur) this._index = cur - 1;
      else if (i > cur && j <= cur) this._index = cur + 1;
      this._squelchSlotChange = true;
      this.insertBefore(slide, ref);
      this._emitDeckChange({ action: 'move', from: i, to: j, slide });
      this._collectSlides();
      this._applyIndex({ showOverlay: false, broadcast: true, reason: 'mutation' });
    }

    // Public API ------------------------------------------------------------

    /** Current slide index (0-based). */
    get index() { return this._index; }
    /** Total slide count. */
    get length() { return this._slides.length; }
    /** Programmatically navigate. */
    goTo(i) { this._go(i, 'api'); }
    next() { this._advance(1, 'api'); }
    prev() { this._advance(-1, 'api'); }
    reset() { this._go(0, 'api'); }
    /** What the next click (dir 1) or the previous one (dir -1) would do, as
     *  { kind: 'reveal'|'slide'|'none', els?, index?, slide? }. Read only. */
    peek(dir) {
      const p = this._plan(dir < 0 ? -1 : 1);
      if (p.kind === 'slide') p.slide = this._slides[p.index];
      return p;
    }
    /** Run the stage's own keyboard mapping for a key pressed in another
     *  window (the presenter notes), so both windows agree. */
    key(e) { this._onKey(e); }
  }

  if (!customElements.get('deck-stage')) {
    customElements.define('deck-stage', DeckStage);
  }
})();

/* ══ STATES AND FLASH ANIMATIONS ═══════════════════════════════════════════
   Added 28 August 2026. Two features that travel together because the second
   is what makes the first worth having.

   A STATE is a section carrying `data-state-group="<id>"`. Sections sharing a
   group are states of one slide: they are navigated like separate slides, they
   share one slide number, and **only the group's primary state reaches print**.
   That is what stops a nine-state build becoming nine pages in a PDF.

   `data-state-primary` marks the primary. If none is marked the first state
   takes the job. If the primary is hidden, the job falls back to the previous
   visible state in the group, then forward, so a hidden primary never leaves a
   group with no page.

   An ANIMATION is `data-entry` or `data-exit` on any element inside a slide,
   valued `flash-left` or `flash-down`. Entry runs when the slide becomes
   visible; exit runs as it leaves. `deckFlash(el, name)` fires the same
   animation at any other time, which is why the CSS is keyed off a class
   rather than off slide changes.

   ponytail: motion blur is a short filter on the moving axis, dropped as it
   lands, rather than a duplicated ghost trail. The ceiling is that it reads as
   a smear rather than a true trail; the upgrade path is a cloned element behind
   the real one, and it doubles the nodes on every animated slide.
   ══════════════════════════════════════════════════════════════════════════ */
(function () {
  var DUR = 300;                       // ms, the whole flash
  var NAMES = { 'flash-left': 'x', 'flash-down': 'y' };

  var css = document.createElement('style');
  css.id = 'deck-stage-flash';
  css.textContent = [
    /* The travel is the element's own size, so a wide thing flies further than
       a narrow one and the motion reads as the same speed on both. */
    '@keyframes deck-flash-in-x{',
    '  from{opacity:0;transform:translateX(100%);filter:blur(6px)}',
    '  70%{opacity:1;transform:translateX(-2%);filter:blur(0)}',
    '  85%{transform:translateX(1%)}',
    '  to{opacity:1;transform:translateX(0);filter:blur(0)}}',
    '@keyframes deck-flash-out-x{',
    '  from{opacity:1;transform:translateX(0);filter:blur(0)}',
    '  to{opacity:0;transform:translateX(-100%);filter:blur(6px)}}',
    '@keyframes deck-flash-in-y{',
    '  from{opacity:0;transform:translateY(-100%);filter:blur(6px)}',
    '  70%{opacity:1;transform:translateY(2%);filter:blur(0)}',
    '  85%{transform:translateY(-1%)}',
    '  to{opacity:1;transform:translateY(0);filter:blur(0)}}',
    '@keyframes deck-flash-out-y{',
    '  from{opacity:1;transform:translateY(0);filter:blur(0)}',
    '  to{opacity:0;transform:translateY(100%);filter:blur(6px)}}',
    '.deck-flash-in-x{animation:deck-flash-in-x ' + DUR + 'ms cubic-bezier(.2,.9,.2,1) both}',
    /* An exit is linear. An ease-in starts slow, and a slow start on the way out
       reads as the element loitering while the next state is already arriving. */
    '.deck-flash-out-x{animation:deck-flash-out-x ' + DUR + 'ms linear both}',
    '.deck-flash-in-y{animation:deck-flash-in-y ' + DUR + 'ms cubic-bezier(.2,.9,.2,1) both}',
    '.deck-flash-out-y{animation:deck-flash-out-y ' + DUR + 'ms linear both}',
    /* Print and reduced motion get the end state and no movement, so a PDF is
       never a page of half-faded elements. */
    '@media print{.deck-flash-in-x,.deck-flash-out-x,.deck-flash-in-y,.deck-flash-out-y{animation:none!important;opacity:1!important;transform:none!important;filter:none!important}}',
    '@media (prefers-reduced-motion: reduce){',
    '  .deck-flash-in-x,.deck-flash-out-x,.deck-flash-in-y,.deck-flash-out-y{animation-duration:1ms!important}}',
    /* A non-primary state is a screen-only frame. */
    '@media print{deck-stage > section[data-state-group]:not([data-state-page]){display:none!important}}',
    /* An exit has to be SEEN, and the stage hides a slide the instant it stops
       being active, so without this the animation plays on an invisible element
       and the reader sees a cut. The outgoing slide is held on top for the
       length of the flash, with a transparent background and everything hidden
       except the elements that are leaving. visibility is inheritable, which is
       what lets one line hide the slide and the next line bring back only the
       parts that should fly out. */
    'deck-stage > section.deck-exiting{opacity:1!important;visibility:hidden!important;',
    '  z-index:5!important;background:transparent!important;pointer-events:none!important}',
    'deck-stage > section.deck-exiting [data-exit]{visibility:visible!important}',
    /* A slide that arrives restyles every element inside it. Chromium passes an
       inherited visibility down by a fast path that skips an element whose last
       style came through an animation (the fades a linked morph runs on the
       arriving slide), so after some back-and-forth such an element kept the
       `hidden` it inherited while its slide was off screen, and stayed invisible
       on a live slide. Any rule keyed on the live attribute that reaches the
       descendants makes the attribute change restyle them in full. A custom
       property is used, not `visibility`, so no element that is meant to be
       hidden (a build, an exit, a brand toggle) is shown by it. */
    'deck-stage > section[data-deck-active] *{--deck-live:1}',
    /* Push holds the outgoing slide in view while it slides off. */
    'deck-stage > section.deck-pushing{opacity:1!important;visibility:visible!important;z-index:4!important;pointer-events:none!important}'
  ].join('\n');
  document.head.appendChild(css);

  function slides() {
    return Array.prototype.slice.call(document.querySelectorAll('deck-stage > section'));
  }
  function isHidden(sec) {
    return sec.hasAttribute('data-hidden-src') || sec.hasAttribute('data-hidden');
  }

  /** Mark one section per group as the page that prints.
   *
   *  The marked primary wins. When it is hidden the job falls back to the
   *  previous visible state, then forward, because a group whose every state is
   *  hidden should contribute no page rather than a hidden one. */
  function markPrintPages() {
    var groups = {};
    slides().forEach(function (sec) {
      var g = sec.getAttribute('data-state-group');
      sec.removeAttribute('data-state-page');
      if (!g) return;
      (groups[g] = groups[g] || []).push(sec);
    });
    Object.keys(groups).forEach(function (g) {
      var list = groups[g];
      var marked = list.filter(function (s) { return s.hasAttribute('data-state-primary'); })[0];
      var pick = marked && !isHidden(marked) ? marked : null;
      if (!pick && marked) {
        var i = list.indexOf(marked);
        for (var b = i - 1; b >= 0 && !pick; b--) if (!isHidden(list[b])) pick = list[b];
        for (var f = i + 1; f < list.length && !pick; f++) if (!isHidden(list[f])) pick = list[f];
      }
      if (!pick) pick = list.filter(function (s) { return !isHidden(s); })[0];
      if (pick) pick.setAttribute('data-state-page', '');
    });
  }

  /** Run one flash on one element, at any time. Returns when it finishes. */
  function deckFlash(el, name) {
    var axis = NAMES[name];
    if (!el || !axis) return Promise.resolve();
    var dir = name.indexOf('out') > -1 ? 'out' : 'in';
    return runClass(el, 'deck-flash-' + dir + '-' + axis);
  }
  function runClass(el, cls, keep) {
    return new Promise(function (done) {
      el.classList.remove(cls);
      void el.offsetWidth;                        // restart a repeated animation
      el.classList.add(cls);
      // An exit KEEPS its class. The animation fills both ends, so dropping the
      // class at animationend snaps the element back to full opacity while the
      // slide is still held on top, and the reader sees it blink back in and
      // then out again. The caller drops the class after the slide is gone.
      var end = function () { if (!keep) el.classList.remove(cls); el.removeEventListener('animationend', end); done(); };
      el.addEventListener('animationend', end);
      setTimeout(end, DUR + 120);                 // never strand an element mid-flash
    });
  }

  function play(sec, attr, dir, keep) {
    if (!sec) return;
    Array.prototype.forEach.call(sec.querySelectorAll('[' + attr + ']'), function (el) {
      var axis = NAMES[el.getAttribute(attr)];
      if (axis) runClass(el, 'deck-flash-' + dir + '-' + axis, keep);
    });
  }
  function clearExit(sec) {
    if (!sec) return;
    Array.prototype.forEach.call(sec.querySelectorAll('[data-exit]'), function (el) {
      el.classList.remove('deck-flash-out-x', 'deck-flash-out-y');
    });
  }

  /* ── Morph, the default transition between states ────────────────────────
     PowerPoint's morph, and the same idea: an element that appears in both
     states does not cut, it travels. The underline under the chosen word gets
     longer for "elephant" and shorter for "mat" rather than jumping.

     Matching is by SIGNATURE, not by hand: an element's tag, classes and place
     among its siblings, walked up to the section. States are generated from one
     template, so the same element has the same signature in every state and
     nothing needs labelling. `data-morph="key"` overrides the signature where
     two elements should be treated as the same thing, and `data-morph="none"`
     opts out.

     An element carrying its own entry or exit animation is left alone, along
     with everything inside it. An explicit animation is a statement that this
     element should arrive its own way, and morphing it as well fights it.

     ponytail: FLIP by transform, plus width and height where they differ. The
     ceiling is that morphing text distorts nothing but also crossfades nothing,
     so a word that changes reads as a cut inside a moving box. Upgrade path is
     a crossfade of two clones, which doubles the nodes on every morphed
     element. */
  // Same clock as a flash, and no easing. A morph that runs longer than the
  // flash beside it, or eases while the flash does not, reads as two separate
  // moves. It is one move.
  // 210ms, not the flash's 300. A flash lands its element at 70% of its keyframes
  // and spends the rest overshooting and settling, so a linear morph on the same
  // clock is still travelling after the word has arrived, and reads as slow.
  var MORPH = 210;
  var MORPH_EASE = 'linear';
  function morphMap(sec, linked) {
    var map = {};
    if (!sec) return map;
    Array.prototype.forEach.call(sec.querySelectorAll('[data-morph]'), function (el) {
      var k = el.getAttribute('data-morph');
      if (!k || k === 'none') return;
      if (!linked && el.closest('[data-entry],[data-exit]')) return;
      map[k] = el;
    });
    return map;
  }
  // The angle an element is drawn at, summed over itself and its ancestors up to
  // its slide. A rotated rect reports only its upright bounding box.
  function angleOf(el) {
    var deg = 0;
    for (var n = el; n && n.tagName !== 'SECTION'; n = n.parentElement) {
      var m = /matrix\(([^)]+)\)/.exec(getComputedStyle(n).transform || '');
      if (m) { var p = m[1].split(',').map(parseFloat); deg += Math.atan2(p[1], p[0]) * 180 / Math.PI; }
    }
    return deg;
  }
  // The box the glyphs occupy, which a block element's own box is not.
  function glyphs(el) {
    var r = document.createRange();
    r.selectNodeContents(el);
    var g = r.getBoundingClientRect();
    return (g.width || g.height) ? g : el.getBoundingClientRect();
  }
  // Adjacent as the presenter steps: nothing lies between the two slides but
  // slides the stepping passes over (skipped, passed, or hidden), so a hidden
  // slide between a linked pair does not break their morph.
  function passedOver(sec) {
    return sec.hasAttribute('data-deck-skip') || sec.hasAttribute('data-deck-pass') ||
           sec.hasAttribute('data-hidden');
  }
  function adjacent(a, b) {
    var all = slides(), i = all.indexOf(a), j = all.indexOf(b);
    if (i < 0 || j < 0 || i === j) return false;
    for (var k = Math.min(i, j) + 1; k < Math.max(i, j); k++) if (!passedOver(all[k])) return false;
    return true;
  }
  function morph(from, to) {
    if (!from || !to || !to.animate) return;
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    // States morph by default. Two ORDINARY slides do not, because moving every
    // shared element between unrelated slides is noise. `data-morph-link` on
    // either of two ADJACENT sections opts that one pair in, which is how a
    // build hands off to the slide that follows it.
    var g = from.getAttribute('data-state-group');
    var linked = false;
    if (!g || g !== to.getAttribute('data-state-group')) {
      linked = from.hasAttribute('data-morph-link') || to.hasAttribute('data-morph-link');
      if (!adjacent(from, to) || !linked) return;
    }
    var was = morphMap(from, linked), now = morphMap(to, linked);
    // `data-morph-ms` on the arriving section slows one hand-off down, for a
    // morph that IS the point of the slide (a shape that stretches as the room
    // watches). Everything else keeps the flash's clock.
    var dur = +to.getAttribute('data-morph-ms') || MORPH;
    // The deck's own scale, for elements that have no offsetWidth to measure it by.
    var secScale = to.offsetWidth ? to.getBoundingClientRect().width / to.offsetWidth : 1;
    var matched = Object.keys(now).filter(function (k) { return was[k]; })
      .map(function (k) { return now[k]; });
    // Only on a LINKED hand-off. Between states an element that appears in the
    // map for the first time is usually a keying artefact rather than a new
    // object, and fading something the reader can already see is a flicker.
    var lead = 0;
    // Under choreo the families own every entrance that does not travel, so
    // morph fades nothing here: only the real travellers are morph's.
    if (linked && !choreoOn()) {
      // Everything on the arriving slide that does not travel waits until the
      // travellers have landed, so the eye follows the morph first and reads
      // the rest of the slide after it. Keyed or not: a card body with no
      // data-morph would otherwise sit there in full while the title glides.
      // data-morph-lead marks a thing the reader must see BEFORE anything moves
      // (the outline a shape leaves behind): it fades in quickly first, and the
      // travellers hold their start pose until it has.
      lead = to.querySelector('[data-morph-lead]') ? 250 : 0;
      var travels = function (el) { return matched.some(function (m) { return el === m || el.contains(m); }); };
      var hold = function (el) {
        Array.prototype.forEach.call(el.children, function (c) {
          // The running header and footer belong to the deck, not the slide.
          if (matched.indexOf(c) > -1 || c.matches('.hd, .ft')) return;
          // A click build not yet built is hidden by CSS; a fade would show it,
          // then drop it again when the fade ends.
          if (c.matches('[data-build]:not([data-built])')) return;
          // Fade to the element's own opacity, never to 1: a drawing set at .16
          // would flash to full and snap back down when the fade ends.
          var o = getComputedStyle(c).opacity;
          if (c.matches('[data-morph-lead]')) {
            c.animate([{ opacity: 0 }, { opacity: o }],
                      { duration: lead, fill: 'backwards', easing: 'linear', id: 'deck-morph' });
            return;
          }
          if (travels(c)) { hold(c); return; }
          c.animate([{ opacity: 0 }, { opacity: o }],
                    { duration: 300, delay: lead + dur, fill: 'backwards', easing: 'linear', id: 'deck-morph' });
        });
      };
      hold(to);
    }
    Object.keys(now).forEach(function (k) {
      var old = was[k];
      if (!old) return;
      // The outgoing element is measured wherever it currently IS, mid-morph or
      // not, so stepping fast chains one morph into the next instead of
      // snapping. The incoming one has any half-finished morph of its own
      // cancelled first, or its natural size is read as whatever that animation
      // was holding.
      now[k].getAnimations().forEach(function (an) { if (an.id === 'deck-morph') an.cancel(); });
      var a = old.getBoundingClientRect(), b = now[k].getBoundingClientRect();
      if (!a.width && !a.height) return;
      // A rect is in SCREEN pixels and the deck is scaled to fit the window, but
      // a width or a translate is set in LAYOUT pixels. Mixing the two makes the
      // morph travel the wrong distance and then jump the rest of the way when
      // the animation releases. Everything below is divided back into layout px.
      // offsetWidth exists on HTML elements only. An inline <svg> has none, and
      // dividing by a stand-in 1 sent it travelling a whole screen width.
      var el = now[k], ow = el.offsetWidth;
      var sc = (ow ? b.width / ow : secScale) || 1;
      // Inside a drawing a CSS translate is in the drawing's user units.
      // ponytail: an SVG child carrying its own transform attribute is skipped,
      // because a CSS transform replaces that attribute for the animation's life.
      // Key its parent or an untransformed child instead.
      var svgChild = el instanceof SVGElement && !(el instanceof SVGSVGElement);
      if (svgChild) {
        if (el.hasAttribute('transform')) return;
        var m = el.getScreenCTM();
        if (m) sc = Math.hypot(m.a, m.b) || sc;
      }
      var dx = (a.left - b.left) / sc, dy = (a.top - b.top) / sc;
      var aw = a.width / sc, bw = b.width / sc, ah = a.height / sc, bh = b.height / sc;
      var dw = Math.abs(aw - bw) > 0.5, dh = Math.abs(ah - bh) > 0.5;
      // An element set at an angle (a stamp) turns as it travels.
      var rot = svgChild ? 0 : angleOf(old) - angleOf(el);
      var turned = Math.abs(rot) > 0.5;
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && !dw && !dh && !turned) return;
      var f = { transform: 'translate(' + dx + 'px,' + dy + 'px)' }, t = { transform: 'none' };
      // Type that changes size has to scale its glyphs, not just its box. FLIP
      // on width alone moves the frame and snaps the glyphs, which reads as a
      // cut inside a moving box. It scales by TRANSFORM, never by animating
      // font-size, width or height: those are layout properties, so every frame
      // reflowed the siblings below the word and the whole slide shuddered.
      var fa = parseFloat(getComputedStyle(old).fontSize) || 0;
      var fb = parseFloat(getComputedStyle(now[k]).fontSize) || 0;
      // A picture (an image, an inline drawing or a shape inside one) scales
      // by transform on both axes, so a shape stretches as it travels.
      // Resizing its box instead would reflow the text laid out around it.
      // `data-morph-scale` opts any element into the same: a placard whose type
      // and stick shrink together, rather than a box the text reflows inside.
      if (el instanceof SVGElement || el.tagName === 'IMG' || el.hasAttribute('data-morph-scale')) {
        if (dw || dh) f.transform += ' scale(' + (bw ? aw / bw : 1) + ',' + (bh ? ah / bh : 1) + ')';
        f.transformOrigin = t.transformOrigin = '0 0';
        if (svgChild) f.transformBox = t.transformBox = 'fill-box';
      } else if (turned || (fa && fb && Math.abs(fa - fb) > 0.5)) {
        // Map glyph centre to glyph centre, turning and scaling about it. A box
        // centre is wrong here: a block headword spans its column, and a stamp
        // carries padding and a border.
        var ga = glyphs(old), gb = glyphs(el);
        var ox = (gb.left + gb.width / 2 - b.left) / sc, oy = (gb.top + gb.height / 2 - b.top) / sc;
        var tx = (ga.left + ga.width / 2 - gb.left - gb.width / 2) / sc;
        var ty = (ga.top + ga.height / 2 - gb.top - gb.height / 2) / sc;
        var s = fa && fb ? fa / fb : 1;
        f.transform = 'translate(' + tx + 'px,' + ty + 'px) rotate(' + rot + 'deg) scale(' + s + ')';
        f.transformOrigin = t.transformOrigin = ox + 'px ' + oy + 'px';
      } else {
        if (dw) { f.width = aw + 'px'; t.width = bw + 'px'; }
        if (dh) { f.height = ah + 'px'; t.height = bh + 'px'; }
        // A box anchored by its right or bottom edge, or centred, moves when
        // its size changes, so the translate measured at the END size lands it
        // in the wrong place at the start. Measure it once at the start size.
        if (dw || dh) {
          var sw = el.style.width, sh = el.style.height;
          if (dw) el.style.width = f.width;
          if (dh) el.style.height = f.height;
          var r = el.getBoundingClientRect();
          el.style.width = sw; el.style.height = sh;
          f.transform = 'translate(' + (a.left - r.left) / sc + 'px,' + (a.top - r.top) / sc + 'px)';
        }
      }
      now[k].animate([f, t], { duration: dur, delay: lead, fill: 'backwards', easing: MORPH_EASE, id: 'deck-morph' });
    });
  }

  /* ── Self-heal: a slide arriving is never mid-exit ──────────────────────
     A stranded animation looks exactly like missing words. An exit flash fills
     BOTH ends of its keyframes, so an element still carrying the class paints
     at opacity 0 while its box keeps its full size, and `.deck-exiting` hides
     everything on a section except the parts that are flying out. Both are
     removed on a setTimeout, and a timer is a promise rather than a guarantee:
     a backgrounded tab throttles it, a paused frame defers it, and stepping
     back onto a slide inside that window arrives before it fires.

     So the ARRIVING slide clears its own leftovers, every time, instead of
     trusting the timer that was meant to. It also says so, because a slide
     that needed healing is the only witness we get to a bug that has never
     reproduced on demand. */
  function healSlide(sec) {
    var found = [];
    if (sec.classList.contains('deck-exiting')) {
      sec.classList.remove('deck-exiting');
      found.push('deck-exiting');
    }
    Array.prototype.forEach.call(
      sec.querySelectorAll('.deck-flash-out-x,.deck-flash-out-y'),
      function (el) {
        el.classList.remove('deck-flash-out-x', 'deck-flash-out-y');
        found.push('out-flash on ' + (el.className || el.tagName).toString().slice(0, 40));
      }
    );
    // A morph does not fill, so it cannot strand an element invisible — but it
    // CAN hold a stale width or font-size that the next morph then measures as
    // the element's natural size. Cancelling is free and keeps the geometry
    // honest.
    Array.prototype.forEach.call(sec.querySelectorAll('*'), function (el) {
      if (!el.getAnimations) return;
      el.getAnimations().forEach(function (an) { if (an.id === 'deck-morph') an.cancel(); });
    });
    if (found.length && window.console && console.warn) {
      console.warn('[deck-stage] healed a stranded animation on slide "' +
        (sec.getAttribute('data-slide-id') || '?') + '": ' + found.join(', '));
    }
  }

  // Whether two slides morph: two states of one slide always do, and two
  // ordinary slides only when adjacent and linked. The same rule morph() runs.
  function morphs(from, to) {
    var g = from.getAttribute('data-state-group');
    if (g && g === to.getAttribute('data-state-group')) return true;
    if (!(adjacent(from, to) &&
          (from.hasAttribute('data-morph-link') || to.hasAttribute('data-morph-link')))) return false;
    // A link on one slide joins it to BOTH neighbours, so a linked pair counts as
    // a morph only when something actually travels between them. Otherwise it
    // pushes, rather than cutting with nothing moving.
    var was = morphMap(from, true);
    return Object.keys(morphMap(to, true)).some(function (k) { return was[k]; });
  }
  // Push: a deck that sets transition="push" on <deck-stage> slides the next
  // slide in and the current one off, on every change that is not a morph.
  // Forward: the slide leaves up off the top and the next rises from below.
  // Back reverses it. Off in print, export, audit and
  // reduced motion, where the change is a cut as before.
  var PUSH = 620;
  function push(from, to) {
    var stage = document.querySelector('deck-stage');
    if (!stage || stage.getAttribute('transition') !== 'push' || !to.animate) return;
    if (document.documentElement.hasAttribute('data-builds-all')) return;
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    var all = slides(), dir = all.indexOf(to) > all.indexOf(from) ? 1 : -1;
    var opts = { duration: PUSH, easing: 'cubic-bezier(.65,0,.35,1)' };
    from.classList.add('deck-pushing');
    from.animate([{ transform: 'translateY(0)' }, { transform: 'translateY(' + (-dir * 100) + '%)' }], opts)
      .finished.then(function () { from.classList.remove('deck-pushing'); },
                     function () { from.classList.remove('deck-pushing'); });
    to.animate([{ transform: 'translateY(' + (dir * 100) + '%)' }, { transform: 'translateY(0)' }], opts);
    parallax(from, to, dir, opts);
  }
  // Parallax: a layer marked data-parallax="0.3" travels at 0.3 of the push, so
  // far layers drift while the slide moves past them. Above 1 it travels faster,
  // for a near layer. It rides on the `translate` property, because the slide
  // and a morph both own `transform`. The offset is in layout pixels, the same
  // space as the slide's own translateY(100%). A slow layer trails the slide, so
  // it needs (1 - speed) of the slide's height of overhang to show no gap.
  function parallax(from, to, dir, opts) {
    // Leaving: the layer ends (1 - speed) of a slide behind. Entering: it starts there.
    [[from, false], [to, true]].forEach(function (side) {
      var sec = side[0], H = sec.offsetHeight;
      sec.querySelectorAll('[data-parallax]').forEach(function (el) {
        var speed = parseFloat(el.getAttribute('data-parallax'));
        if (isNaN(speed) || speed === 1 || !el.animate) return;
        el.animate([{ translate: side[1] ? '0 ' + (-dir * H * (1 - speed)) + 'px' : '0 0' },
                    { translate: side[1] ? '0 0' : '0 ' + (dir * H * (1 - speed)) + 'px' }], opts);
      });
    });
  }

  /* ── Choreography: <deck-stage transition="choreo"> ──────────────────────
     Ported from a hand-tuned workshop deck (its general half only). Every
     forward change is an exit, then an entrance:

     - The outgoing slide is held on top with a clear background while its
       parts leave: art blurs and fades, words lift away (about 0.45 s). The
       footer stays where it is; only its source line (.mx-source) and its
       number fade.
     - The incoming slide builds in families: .mx-develop art develops out of
       the paper, .mx-ink headlines soak in left to right, .mx-count numbers run
       up from zero, .mx-stamp numbers thump down. Unmarked parts take a default:
       h1/h2 ink, an image or a layer stack develops, anything else rises.
     - The brand (.mx-brand) and the footer travel to their new place (FLIP)
       when they moved.

     One owner per element: morph() runs first, and anything it animated is left
     alone here. Push stays off (push() runs only for transition="push").
     Entrances fill backwards only, so the settled frame is the slide's own CSS.
     A key or click during a change lands it. Going back fades in 0.28 s to the
     settled slide; reduced motion gets a 0.2 s crossfade. Print, ?export and
     ?audit (data-builds-all) get no motion. Every animation here has an id
     starting `mx-`, and the next change releases all of them. */
  var EASE_OUT = 'cubic-bezier(.2,.8,.2,1)', EASE_IN = 'cubic-bezier(.55,0,.8,.3)';
  var INOUT = 'cubic-bezier(.65,0,.35,1)';
  var MELT = 460, CT0 = 180;
  var NUMBER = '[data-slide-number],[data-pptx-brand="number"]';   // the hooks renumber() fills
  var ART = '.mx-develop, img, picture, video, .deck-layers';
  function choreoOn() {
    var st = document.querySelector('deck-stage');
    return !!(st && st.getAttribute('transition') === 'choreo');
  }
  function mxA(el, id, kf, o) {
    if (!el || !el.animate) return null;
    o.fill = o.fill || 'backwards';
    o.id = id;
    // Keyframe opacity is a share of the element's authored opacity, so a
    // drawing set at .5 enters to .5 and leaves from .5, never snapping via 1.
    // ponytail: read while no choreo animation holds it; a morph fade still
    // running on the element would be read as its authored value.
    var a = +getComputedStyle(el).opacity;
    if (a < 1) kf = kf.map(function (k) {
      if (k.opacity === undefined) return k;
      var c = Object.assign({}, k); c.opacity = k.opacity * a; return c;
    });
    return el.animate(kf, o);
  }
  // Everything morph animated on the arriving slide is morph's.
  function claimedBy(sec) {
    var out = [];
    sec.getAnimations({ subtree: true }).forEach(function (a) {
      if (a.id === 'deck-morph' && a.effect && a.effect.target) out.push(a.effect.target);
    });
    return out;
  }
  function owned(el, claimed) {
    return claimed.some(function (c) { return c === el || el.contains(c) || c.contains(el); });
  }

  var held = null;
  function choreoRelease() {
    if (!held) return;
    var h = held; held = null;
    clearTimeout(h.timer);
    h.sec.classList.remove('mx-out', 'mx-clear');        // hidden first, then reset
    h.anims.forEach(function (a) { try { a && a.cancel(); } catch (e) {} });
  }
  function hold(sec, clear, dur) {
    choreoRelease();
    sec.classList.add('mx-out');
    if (clear) sec.classList.add('mx-clear');
    held = { sec: sec, anims: [], timer: setTimeout(choreoRelease, dur + 80) };
    return held;
  }
  function keep(a) { if (a && held) held.anims.push(a); return a; }
  // Finish every finite choreography animation on one slide: its settled frame.
  function landChoreo(sec) {
    if (!sec || !sec.getAnimations) return;
    sec.getAnimations({ subtree: true }).forEach(function (a) {
      if (a.id && a.id.indexOf('mx-') === 0 && a.effect &&
          a.effect.getComputedTiming().endTime !== Infinity) a.finish();
    });
  }
  // A key, click or tap during a change lands it at once. The engine's own
  // click rule then does whatever the key asks.
  ['keydown', 'pointerdown'].forEach(function (t) {
    window.addEventListener(t, function () {
      if (!choreoOn()) return;
      choreoRelease();
      landChoreo(document.querySelector('deck-stage > section[data-deck-active]'));
      // Authored flashes land too: the exit hold drops, entry flashes end.
      document.querySelectorAll('deck-stage > section.deck-exiting').forEach(function (sec) {
        sec.classList.remove('deck-exiting');
        clearExit(sec);
      });
      document.querySelectorAll('deck-stage > section .deck-flash-in-x, deck-stage > section .deck-flash-in-y')
        .forEach(function (el) { el.classList.remove('deck-flash-in-x', 'deck-flash-in-y'); });
    }, true);
  });

  /* The parts of a slide, in the order they move. The footer belongs to the deck. */
  function parts(sec) {
    return Array.prototype.filter.call(sec.children, function (el) {
      return !el.matches('.slide-foot, script, style, template');
    });
  }
  function brandOf(sec) { return sec.querySelector('.mx-brand'); }
  // Things that travel: the brand, and the footer when it sits somewhere else.
  function pairs(out, inc) {
    var list = [];
    // The footer first: flip() moves a brand inside it relative to it.
    var fo = out.querySelector(':scope > .slide-foot'), fi = inc.querySelector(':scope > .slide-foot');
    if (fo && fi) list.push([fo, fi]);
    var bo = brandOf(out), bi = brandOf(inc);
    if (bo && bi) list.push([bo, bi]);
    return list;
  }
  function moved(a, b) {
    var r = a.getBoundingClientRect(), s = b.getBoundingClientRect();
    return Math.abs(r.left - s.left) > 0.5 || Math.abs(r.top - s.top) > 0.5 || Math.abs(r.width - s.width) > 0.5;
  }

  /* ── Exits ── */
  function gone(el) {
    keep(mxA(el, 'mx-exit', [{ opacity: 0 }, { opacity: 0 }], { duration: 99999, fill: 'forwards' }));
  }
  function footerOut(out, inc) {
    var fo = out.querySelector(':scope > .slide-foot'), fi = inc.querySelector(':scope > .slide-foot');
    if (!fo) return;
    if (!fi) { keep(mxA(fo, 'mx-exit', [{ opacity: 1 }, { opacity: 0 }], { duration: 260, fill: 'forwards' })); return; }
    var so = fo.querySelector('.mx-source'), si = fi.querySelector('.mx-source');
    if (so) keep(mxA(so, 'mx-exit', (si && si.textContent === so.textContent) ? [{ opacity: 0 }, { opacity: 0 }] : [{ opacity: 1 }, { opacity: 0 }],
                     { duration: 220, fill: 'forwards' }));
    fo.querySelectorAll(NUMBER).forEach(function (n) {
      keep(mxA(n, 'mx-exit', [{ opacity: 1 }, { opacity: 0 }], { duration: 160, fill: 'forwards' }));
    });
  }
  function textOut(el, i) {
    keep(mxA(el, 'mx-exit', [{ opacity: 1, translate: '0 0', filter: 'blur(0px)' },
                             { opacity: 0, translate: '0 -14px', filter: 'blur(3px)' }],
             { duration: 300, delay: i * 35, easing: EASE_IN, fill: 'both' }));
  }
  function artOut(el, dur) {
    keep(mxA(el, 'mx-exit', [{ opacity: 1, filter: 'blur(0px)' }, { opacity: 0, filter: 'blur(5px)' }],
             { duration: dur, easing: 'cubic-bezier(.4,0,.7,.6)', fill: 'both' }));
  }
  function meltOut(out, inc, dur) {
    hold(out, true, dur + 120);
    footerOut(out, inc);
    var t = 0, travellers = pairs(out, inc).filter(function (p) { return moved(p[0], p[1]); })
      .map(function (p) { return p[0]; });
    // The outgoing half of a morph pair hides at once: the traveller is the new one.
    var keyed = {};
    inc.querySelectorAll('[data-morph]').forEach(function (el) { keyed[el.getAttribute('data-morph')] = 1; });
    var claimed = claimedBy(inc).length;
    parts(out).forEach(function (el) {
      if (travellers.indexOf(el) > -1 || el.matches('.mx-brand')) { gone(el); return; }
      if (el.matches(ART)) { artOut(el, dur); return; }
      textOut(el, t++);
    });
    travellers.forEach(gone);
    if (claimed) out.querySelectorAll('[data-morph]').forEach(function (el) {
      if (keyed[el.getAttribute('data-morph')]) gone(el);
    });
  }
  function fadeOut(out, dur) {
    hold(out, false, dur);
    keep(mxA(out, 'mx-fade', [{ opacity: 1 }, { opacity: 0 }], { duration: dur, easing: 'linear', fill: 'both' }));
  }

  /* ── Entrances by family ── */
  function ink(el, delay, dur) {
    var centre = getComputedStyle(el).textAlign === 'center';
    mxA(el, 'mx-ink', [{ clipPath: centre ? 'inset(-40px 50% -40px 50%)' : 'inset(-40px 100% -40px -40px)', opacity: .2, filter: 'blur(6px)', translate: '0 6px' },
                       { offset: .55, opacity: 1, filter: 'blur(1.2px)' },
                       { clipPath: 'inset(-40px -40px -40px -40px)', opacity: 1, filter: 'blur(0px)', translate: '0 0' }],
        { duration: dur || 820, delay: delay, easing: 'cubic-bezier(.3,.55,.25,1)' });
  }
  function rise(el, delay, dur, id) {
    mxA(el, id || 'mx-rise', [{ opacity: 0, translate: '0 18px', filter: 'blur(3px)' }, { opacity: 1, translate: '0 0', filter: 'blur(0px)' }],
        { duration: dur || 560, delay: delay, easing: EASE_OUT });
  }
  function stamp(el, delay) {
    mxA(el, 'mx-stamp', [{ opacity: 0, scale: '1.7', rotate: '-5deg' }, { offset: .55, opacity: 1, scale: '.96', rotate: '0deg' },
                         { offset: .78, scale: '1.02' }, { opacity: 1, scale: '1', rotate: '0deg' }],
        { duration: 460, delay: delay, easing: 'cubic-bezier(.4,0,.6,1)' });
  }
  // The number runs up from zero while it fades in. A driver animation keeps
  // time, so finishing it (a click, the next change) lands the real text.
  var NUM = /\d[\d,]*(\.\d+)?/;
  function count(el, delay, dur) {
    rise(el, delay, 420, 'mx-count');
    var w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), node = null;
    for (var n = w.nextNode(); n; n = w.nextNode()) if (NUM.test(n.nodeValue)) { node = n; break; }
    if (!node) return;
    var orig = node.nodeValue, m = NUM.exec(orig), txt = m[0];
    var dec = m[1] ? m[1].length - 1 : 0, comma = txt.indexOf(',') > -1;
    var target = parseFloat(txt.replace(/,/g, ''));
    var drv = mxA(el, 'mx-clock', [{ outlineOffset: '0px' }, { outlineOffset: '0px' }], { duration: dur, delay: delay, fill: 'none' });
    function fmt(v) {
      var s = v.toFixed(dec);
      if (comma) s = s.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
      return orig.slice(0, m.index) + s + orig.slice(m.index + txt.length);
    }
    // ponytail: one frame loop per counted number, ended by its driver. It
    // never outlives the driver, which every change finishes or cancels.
    function tick() {
      if (!drv || drv.playState === 'finished' || drv.playState === 'idle' || !el.isConnected) { node.nodeValue = orig; return; }
      var p = Math.max(0, Math.min(1, ((drv.currentTime || 0) - delay) / dur));
      node.nodeValue = fmt(target * (1 - Math.pow(1 - p, 3)));
      requestAnimationFrame(tick);
    }
    node.nodeValue = fmt(0);
    requestAnimationFrame(tick);
    // A landed change finishes (or cancels) the driver: show the real text now,
    // not on the next frame, so a read straight after the key sees it.
    var real = function () { node.nodeValue = orig; };
    if (drv) drv.finished.then(real, real);
  }
  var FAMILY = ['mx-ink', 'mx-count', 'mx-stamp', 'mx-develop'];
  function familyOf(el) {
    for (var i = 0; i < FAMILY.length; i++) if (el.classList.contains(FAMILY[i])) return FAMILY[i].slice(3);
    if (el.matches('h1, h2')) return 'ink';
    if (el.matches(ART)) return 'develop';
    return null;
  }
  // A plain wrapper (a div with element children and no text of its own) is
  // walked into, so its headline and caption move by their own families.
  function wrapper(el) {
    if (el.tagName !== 'DIV' || !el.children.length || el.matches('.deck-layers')) return false;
    return !Array.prototype.some.call(el.childNodes, function (n) { return n.nodeType === 3 && n.nodeValue.trim(); });
  }
  function words(sec, claimed) {
    var list = [];
    function walk(el) {
      if (el.matches('[data-build], .mx-brand, .slide-foot')) return;
      var f = familyOf(el);
      if (f === 'develop') return;
      if (!f && (wrapper(el) || owned(el, claimed) && el.children.length)) { Array.prototype.forEach.call(el.children, walk); return; }
      if (owned(el, claimed)) return;
      list.push([el, f || 'rise']);
    }
    parts(sec).forEach(walk);
    return list;
  }
  function wordsIn(sec, T0, claimed) {
    var t = { ink: T0 + 120, count: T0 + 520, rise: T0 + 640, stamp: T0 + 900 };
    words(sec, claimed).forEach(function (p) {
      var el = p[0], f = p[1], d = t[f];
      if (f === 'ink') { ink(el, d); t.ink += 160; t.rise = Math.max(t.rise, d + 520); }
      else if (f === 'count') { count(el, d, 1000); t.count += 260; t.rise = Math.max(t.rise, d + 200); }
      else if (f === 'stamp') { stamp(el, d); t.stamp += 380; t.rise = Math.max(t.rise, d + 260); }
      else { rise(el, d); t.rise += 130; }
    });
  }
  // The art develops out of the paper. A build inside it keeps its own entrance.
  function artIn(sec, T0, claimed) {
    var art = [];
    parts(sec).forEach(function walk(el) {
      if (el.matches('[data-build], .mx-brand')) return;
      if (familyOf(el) === 'develop') { art.push(el); return; }
      if (wrapper(el)) Array.prototype.forEach.call(el.children, walk);
    });
    art.forEach(function (el) {
      if (owned(el, claimed) && !el.querySelector('[data-build]')) return;
      var targets = el.querySelector('[data-build]')
        ? Array.prototype.filter.call(el.children, function (c) { return !c.matches('[data-build]') && !owned(c, claimed); })
        : [el];
      targets.forEach(function (x) {
        mxA(x, 'mx-develop', [{ opacity: 0, filter: 'blur(9px)', scale: '1.035' }, { offset: .6, opacity: 1 },
                              { opacity: 1, filter: 'blur(0px)', scale: '1' }],
            { duration: 1000, delay: T0, easing: EASE_OUT });
      });
    });
  }
  function footerIn(sec, out, T0) {
    var fi = sec.querySelector(':scope > .slide-foot');
    if (!fi) return;
    var fo = out.querySelector(':scope > .slide-foot');
    var bi = fi.querySelector('.mx-brand');
    if (bi && !brandOf(out)) mxA(bi, 'mx-foot', [{ opacity: 0 }, { opacity: 1 }], { duration: 500, delay: T0 });
    var si = fi.querySelector('.mx-source'), so = fo && fo.querySelector('.mx-source');
    if (si && !(so && so.textContent === si.textContent)) mxA(si, 'mx-foot', [{ opacity: 0 }, { opacity: 1 }], { duration: 420, delay: T0 + 200 });
    fi.querySelectorAll(NUMBER).forEach(function (n) {
      mxA(n, 'mx-foot', [{ opacity: 0 }, { opacity: 1 }], { duration: 300, delay: 120 });
    });
  }
  function flip(out, inc, claimed) {
    var s = inc.offsetWidth ? inc.getBoundingClientRect().width / inc.offsetWidth : 1;
    var moving = [];                                   // [element, old box, new box]
    // Every box is measured before any of them is animated.
    pairs(out, inc).filter(function (p) { return !owned(p[1], claimed) && moved(p[0], p[1]); })
    .map(function (p) { return [p[1], p[0].getBoundingClientRect(), p[1].getBoundingClientRect()]; })
    .forEach(function (p) {
      var el = p[0], a = p[1], b = p[2];
      if (!b.width) return;
      var k = 1, x = a.left - b.left, y = a.top - b.top;
      // Inside a footer that travels too: the footer's own start transform
      // already moves it, so undo that rather than compose the two moves.
      var up = moving.filter(function (m) { return m[0].contains(el); })[0];
      if (up) {
        k = up[1].width / up[2].width;
        x = (a.left - up[1].left) / k - (b.left - up[2].left);
        y = (a.top - up[1].top) / k - (b.top - up[2].top);
      }
      moving.push([el, a, b]);
      mxA(el, 'mx-flip', [{ transform: 'translate(' + x / s + 'px,' + y / s + 'px) scale(' + a.width / b.width / k + ')', transformOrigin: '0 0' },
                          { transform: 'none', transformOrigin: '0 0' }],
          { duration: 760, easing: INOUT });
    });
  }
  // Going back: a build the engine just marked built runs its CSS transition
  // after the slide is on screen. Land them all, so the slide arrives settled.
  function landBuilds(sec) {
    sec.querySelectorAll('[data-build]').forEach(function (el) {
      el.getAnimations({ subtree: true }).forEach(function (a) {
        if (typeof CSSTransition !== 'undefined' && a instanceof CSSTransition) a.finish();
      });
    });
  }

  function choreo(out, inc) {
    // The slide that leaves lets go of whatever it was still playing.
    landChoreo(out);
    if (!choreoOn() || !out || !inc || out === inc || !inc.animate) return;
    if (document.documentElement.hasAttribute('data-builds-all')) return;
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) { fadeOut(out, 200); return; }
    var all = slides();
    if (all.indexOf(inc) < all.indexOf(out)) { landBuilds(inc); fadeOut(out, 280); return; }
    // A data-entry element plays its authored flash, so it is claimed too.
    var claimed = claimedBy(inc).concat(Array.prototype.slice.call(inc.querySelectorAll('[data-entry]')));
    // An authored exit flash (data-exit) owns this change's exit: its own hold
    // (deck-exiting) replaces the melt, and the entrance half still runs.
    if (!out.querySelector('[data-exit]')) meltOut(out, inc, MELT);
    artIn(inc, CT0, claimed);
    flip(out, inc, claimed);
    footerIn(inc, out, CT0);
    wordsIn(inc, CT0, claimed);
  }

  var choreoCss = document.createElement('style');
  choreoCss.id = 'deck-stage-choreo';
  /* The held slide: shown and on top, but its opacity is a normal rule so a
     crossfade can animate it. */
  choreoCss.textContent =
    'deck-stage > section.mx-out{opacity:1;visibility:visible!important;z-index:4!important;pointer-events:none!important}\n' +
    'deck-stage > section.mx-out.mx-clear{background:transparent!important}';
  document.head.appendChild(choreoCss);

  var last = null;
  function onChange() {
    var live = document.querySelector('deck-stage > section[data-deck-active]');
    if (live === last) return;
    var leaving = last;
    // Before the morph measures anything: a slide holding a stranded exit is
    // the wrong geometry to morph FROM and the wrong thing to show.
    if (live) healSlide(live);
    // A slide still held from the last choreography lets go before anything
    // is measured.
    choreoRelease();
    // Measured before anything is hidden or animated, because a morph needs the
    // outgoing element's real geometry.
    morph(leaving, live);
    if (leaving && live && !morphs(leaving, live)) push(leaving, live);
    // After morph, so it can leave alone whatever morph claimed.
    if (leaving && live) choreo(leaving, live);
    if (leaving && leaving.querySelector('[data-exit]')) {
      // Hold it on top for the length of the flash, then let it go. Runs in both
      // directions: going back through a build should undo it, not cut to it.
      leaving.classList.add('deck-exiting');
      play(leaving, 'data-exit', 'out', true);
      setTimeout(function () {
        leaving.classList.remove('deck-exiting');   // hidden first, then reset
        clearExit(leaving);
      }, DUR + 40);
    }
    if (live) play(live, 'data-entry', 'in');
    last = live;
    renumber();
  }

  var stage = document.querySelector('deck-stage');
  if (stage) {
    markPrintPages();
    onChange();
    new MutationObserver(function () { markPrintPages(); onChange(); })
      .observe(stage, { subtree: true, attributes: true,
                        attributeFilter: ['data-deck-active', 'data-hidden', 'data-hidden-src',
                                          'data-state-primary', 'data-state-group', 'data-deck-skip'] });
  }
  window.addEventListener('beforeprint', markPrintPages);

  /* The counter counts SLIDES, and a group of states is one slide. Without this
     a nine-state build reads "12 / 37" while the slide's own footer says 08,
     and the presenter believes one of them. */
  // One numbering. While reviewing, every counter shows a slide's position in
  // the deck, hidden slides included: the review bar, the comment payload and
  // the overview all use that number, so a slide is called the same thing
  // everywhere. Presenting, print and export number only the slides shown,
  // so the room never sees a jump past a hidden slide. A slide's footer number
  // is any [data-slide-number] or [data-pptx-brand="number"] element in it.
  function shown(sec) {
    return !(sec.hasAttribute('data-hidden') || sec.hasAttribute('data-deck-pass') || sec.hasAttribute('data-deck-skip'));
  }
  var printing = false;
  window.addEventListener('beforeprint', function () { printing = true; renumber(); });
  window.addEventListener('afterprint', function () { printing = false; renumber(); });
  function slideNumbers(all) {
    var presenting = printing || document.body.classList.contains('dcx-performing') ||
      document.documentElement.hasAttribute('data-builds-all');
    var n = 0, seen = null, numbers = [];
    all.forEach(function (sec, i) {
      if (!presenting) { numbers.push(i + 1); return; }
      if (!shown(sec)) { numbers.push(0); return; }
      var g = sec.getAttribute('data-state-group');
      if (!g || g !== seen) n++;
      seen = g || null;
      numbers.push(n);
    });
    return { numbers: numbers, total: presenting ? n : all.length };
  }
  function renumber() {
    var all = slides(), count = slideNumbers(all), numbers = count.numbers;
    all.forEach(function (sec, i) {
      sec.querySelectorAll('[data-slide-number],[data-pptx-brand="number"]').forEach(function (el) {
        el.textContent = String(numbers[i]);
      });
    });
    var stageEl = document.querySelector('deck-stage');
    if (!stageEl || !stageEl.shadowRoot) return;
    var cur = stageEl.shadowRoot.querySelector('.current');
    var tot = stageEl.shadowRoot.querySelector('.total');
    if (!cur || !tot) return;
    tot.textContent = String(count.total);
    var live = document.querySelector('deck-stage > section[data-deck-active]');
    var i = all.indexOf(live);
    if (i > -1) cur.textContent = String(numbers[i]);
  }

  window.deckFlash = deckFlash;
  window.deckMorph = morph;
  window.deckStatePages = markPrintPages;
  window.deckSlideNumbers = slideNumbers;
  window.deckRenumber = renumber;
})();

// Audit, export and print see every click build at once.
if (/[?&](export|audit|print)\b/.test(location.search)) document.documentElement.setAttribute('data-builds-all', '');
