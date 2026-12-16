---
name: peakstate-deck
description: Build an HTML slide deck, review it in the browser, and export it to PowerPoint with editable text. Use when authoring or editing a deck, when delivering a deck the reader is meant to comment on, when a deck comment payload comes back, or when a deck needs a .pptx or a print-ready PDF. Pairs with peakstate-brief, which does the review half for documents.
---

# peakstate-deck

One tool, three jobs: **author** a deck as a single standalone HTML file, **review** it in
the browser and round-trip the comments, **export** it to native PowerPoint.

**The HTML deck is the deliverable.** Export to PowerPoint only when the user asks for a `.pptx` in
that request. Never add an export step to a build, and never send a `.pptx` unasked. The first
`.pptx` request installs the export prerequisites (`README.md`, "Installing with Claude Code").

A deck is one `index.html` with `deck-stage.js` and `deck-tools.js` beside it. No build step, no server, no
framework. `index.html?audit` reports per-slide overflow; "all N slides clean" is the pass.
`index.html?motion` reports when each slide's motion settles (`reference/motion-and-metaphor.md`).
**If `/draft-eval` is installed, run its first-cut gate once per first cut and once per re-outline round** (`/draft-eval`, "The first-cut gate"): grade every presented slide, make one repair pass on the slides that fail, grade those again, and let it write the gate record. Run the full scoring loop only when the user asks for it. If `/draft-eval` is not installed, say it is missing and continue. After any other change, run only the overflow audit (`index.html?audit`), the em-dash check
and, if a claim changed and `/sourced` is installed, the SOURCED re-audit of that claim, then stop. If a small round still needs a check and `/draft-eval` is installed, score only the audit set: the changed slides plus a
few unchanged ones as a baseline, which its `score_round.py audit` selects.

| Job | Start here |
|---|---|
| Author or edit a deck | `slides/README.md` — the runtime, the surfaces, the five treatments |
| Scaffold a new deck | `python3 bin/deck init <folder>` |
| Export to PowerPoint, only when asked | `python3 slides/export-pptx.py --deck /abs/path/index.html`, then `reference/powerpoint-export.md` |
| Add the review layer | The next section |
| Work a returned payload | `reference/the-payload.md` |

## Read the brand kit first

**Before authoring or editing a deck, read its brand kit's `DESIGN.md` and `rules.md`.** The kit
sets the look and the house rules; this file sets the craft rules that suit any brand.

- **Which kit:** for an existing deck, the kit that `theme.json` beside `index.html` names. For a new
  deck, the active kit in `config.json` in the config folder (`$XDG_CONFIG_HOME/peakstate-deck`,
  else `~/.config/peakstate-deck`), which `bin/deck init` copies in.
- **Where the files live:** `<config>/themes/<name>/`, where `<config>` is the config folder above.
  For a new deck, `<name>` is the kit given by `--theme` at init, else the active kit in `config.json`.
  For an existing deck, `<name>` is the `name` in the deck's `theme.json`.
  If that folder is not on this machine (a shared deck), treat it as No kit for rules, but keep the deck's existing CSS.
- **The kit wins on conflict.** Where the kit's `DESIGN.md` or `rules.md` and this file disagree,
  follow the kit.
- **No kit:** the built-in default look and this file alone apply.

## First-run setup

**When a deck request arrives and the config folder does not exist, read `reference/setup.md`
before building anything.** It offers three choices in one line, and two of them build the deck
first, so setup never blocks the deck. Read it too when the user says "change my brand", "set up
my brand" or "add a brand kit".

## Design the arc before the slides

**If `/narrative-arc` is installed, run it before authoring or reflowing a deck; if it is not installed, say it is missing and continue.** It names the audience, the job the deck does for them, the beliefs and pains they arrive with, the shift, and each section's premise with the move it makes. For a talk, it shapes the deck in four acts.

- **The spine is provisional.** Build fast first slides on the frame the author chose, without waiting for a full sign-off, so the author has something to react to. Say on the planning slide that the spine is provisional. The spine locks at the author's final outline.
- **The slides carry the claims; the speaker notes are a briefing.** The notes format is below.
- **The first slide of each section names the belief it answers.**
- **The background comes first.** Build the trends and drivers before any slide that offers a fix, in the order the spine gives. The first solution starts at or after 40% of the running time, and the planning slide gives its clock time.
- **Teach the vocabulary before the audience applies it**, and end on a few concrete first moves rather than on a method.

## Name the round

**Every build names its round type in the deck, so a reader and a check can tell what kind of build they hold.** There are three round types.

| Round | When it applies |
|---|---|
| `first-cut` | The first build the author sees. A provisional spine still counts. |
| `comment` | A round that works through a comment payload on a deck the author has seen. |
| `re-outline` | A rebuild after the author sends a new outline from scratch. |

- **Write the round type in the `deck-round` meta, beside `deck-build-hash`, on every build** (see "Install it into a deck"). A later build replaces both values. A round that is not a first cut and has no new outline is a `comment` round.
- **If `/draft-eval` is installed, a `first-cut` or `re-outline` build runs the first-cut gate before it is delivered** (`/draft-eval`, "The first-cut gate"; see the top of this file). Do not deliver it until the gate record exists for the build hash in the meta. A `comment` round does not run the gate.
- **A first cut on a provisional spine says so on its planning slide.** The gate still runs.

### The re-outline round

**When the author sends a new outline, the author approves a keep, replace and new table before any slide changes.** Rebuilding first and asking afterwards is the failure this round exists to stop.

- **Map every existing slide to the new outline.** Give each slide its new section and one verdict: `keep` (it moves as it is), `replace` (the slide maps to a section of the new outline but is rebuilt) or `drop`. Add a row with the verdict `new` for each slide the new outline needs that the deck does not have.
- **Deliver the table to the author**, one row per slide: slide, new section, verdict (keep, replace or new, or drop with no new section), and a one-line reason.
- **Rebuild only after the author answers.** Apply the verdicts the author confirmed or changed, then write `deck-round` as `re-outline` and run the first-cut gate.
- **Record the share kept** in the talk log beside the deck: the slides kept over the slides in the deck before the round, for example `kept 14 of 22 (64%)`.

## Speaker notes are a briefing

**Every presented slide's speaker note carries five short lines, so the speaker can glance at it and know what to say.**

    "The point of the slide, in quotes." (Why the slide looks this way.)
    Story: one or two stories from the bank, named in a few words.
    Number: its spoken form, any inference kept apart, and the source to name if asked.
    Bridge: the question that leads into the next slide.
    Likely question: the one this audience will ask, with a short answer.

- **Leave a line out only when it has nothing to carry**, for example on a slide with no number.
- **Move tags, clock times and stage directions never go in the notes.** They go on the hidden planning slide (below).
- **Sources and limits stay in `#slide-sources`**, never in the note.

## Build the moments the arc planned

**Every moment on the arc sheet gets built on a slide, or placed on the planning slide beside the slide it belongs to.** The arc names each section's move, the peak at the end of act 3, the closing line in quotes, the S.T.A.R. moment, the stories, the light moments and, if the arc sheet uses one, the confession; the deck makes them happen. How to build each pattern is in `reference/moments.md`.

- **The patterns:** the demo summary slide, the emulated live demonstration (at most once, for the S.T.A.R. moment), the pattern-break slide, physical scale, guess-then-reveal (two per talk), live scoring in the room, the repeatable line per section, the confession slide (optional), the offer, and the closing slide that mirrors the title.
- **A demo is one summary slide**, about 15 seconds of talk: what the tool did and what it changed, with the detail behind a QR code on the slide.
- **The offer lives on a slide, a QR code and a hand-out**, never in the speaker's mouth.
- **The short cut is planned on the planning slide.** It drops the optional beats first, then the demos. Stories and emotional beats stay.
- **The check is `/draft-eval`'s moments group, when `/draft-eval` is installed** (if it is not, say it is missing and continue). The required checks are `four_acts`, `peak_and_end`, `five_moves`, `people_and_stories`, `wrong_and_credible`, `notes_briefing` and `pain_before_solution`, and each must pass. The recommended checks are `star_moment`, `quoted_close` and `light_moment`; they are reported and never block.

## Audit the claims with SOURCED

**When `/sourced` is installed, a deck is not finished until `index.html.sourced` sits beside
`index.html`.** If it is not installed, say it is missing and continue. A deck makes claims for a
room to rely on, so every deck is audited with `/sourced audit <deck>/index.html`, whatever its
size and whether or not it is presented. The sidecar records each load-bearing claim on the
slides and in the speaker notes, the source it rests on with the verbatim sentence and its
locator, and the four-label provenance block.

- **Audit when the first full draft is done**, before the deck is delivered or published.
- **Re-audit the changed claims after any round that adds, removes or changes a claim**: a new
  number, a new example, a new source or a softened line. A layout-only round needs no re-audit.
- **Run `/sourced check` before every delivery**, so a source that moved or died is caught before
  the room repeats it.
- **A check done in conversation is not recorded.** When a claim is questioned and verified,
  write the result into the sidecar as evidence in the same turn.

## Say who the deck is for on a hidden charter slide

**Every deck carries a hidden charter slide straight after the title slide.** It tells a presenter, a
reviewer or a future editor, in under a minute, who the deck is for and what it does, so nobody has
to reconstruct the arc to decide whether to use it. It is filled from the arc sheet, never invented
at build time.

    <section data-role="charter" data-hidden data-hidden-src>
      <h2>Who this deck is for</h2>
      <dl>
        <dt>For</dt><dd>Who is in the room, what they know, what they answer for.</dd>
        <dt>Run it when</dt><dd>The moment it fits, its format and length, and what to run before or after it.</dd>
        <dt>The journey</dt><dd>From "what they would say arriving" to "what they can say leaving".</dd>
      </dl>
      <h3>It answers</h3>
      <ol><li>Three to five questions the audience leaves able to answer, each one a full question in their words.</li></ol>
    </section>

- **Four parts, always:** the audience, when to run it, the journey in one from-to line, and three to
  five questions it answers. Write the questions as the audience would ask them; they double as the
  learning outcomes.
- **"Run it when" names the sequence** where the deck is one of a set: which deck comes before, which
  after, and what changes if it runs alone.
- **Same hidden attributes as the terms slide** (`data-hidden` and `data-hidden-src`), so it never
  presents and never counts as a presented slide.
- **It sits at position two**, before the terms slide, because the reader decides whether the deck is
  the right one before learning its vocabulary.

## Decide the terms on a hidden slide

**A deck decides which terms it uses and which it does not, before any slide is built.** The slide is titled **Definitions** and renders each kept term as a boxed card (`.defs-grid .term`, the same shape as the peakstate-brief definitions block), in large type. When the terms do not fit at 24px, split them across two Definitions slides rather than shrinking the text. Prefer plain English. A term that is not plain English stays only if it earns its place, and then a visible slide introduces it early, visually, with a metaphor or an example, before its first use. A taxonomy id such as D1 is fine when its letter means something and the id is reused wherever that item appears.

The decisions live on a hidden terms slide early in the deck:

    <section data-role="terms" data-hidden data-hidden-src>
      <dl>
        <dt>churn</dt><dd>Customers who leave in a period. Introduced on the retention slide.</dd>
      </dl>
      <ul><li><s>synergy</s> &rarr; working together</li></ul>
    </section>

- **Each kept term is one `<dt>term</dt><dd>definition</dd>` pair.** Terms set aside go in a list with the plain words used instead, never in a `<dt>`, so every `<dt>` is a term in use.
- **The visible slide that introduces a term carries `data-introduces="term"`**, comma-separated for several (`data-introduces="churn,cohort"`). Spell each term exactly as its `<dt>`.
- **Write both hidden attributes.** The runtime reads `data-hidden-src`: it dims the slide in edit mode and skips it when presenting. `data-hidden` is the shared marker that evaluators read, and the review layer rewrites it from `data-hidden-src` on load, so it cannot stand alone. A generator's `hidden=True` emits `data-hidden-src`; add `data-hidden` beside it.

## The backstage layer: hidden slides after the content

**Everything the speaker needs and the room never sees lives on hidden backstage slides placed after the last presented slide.** They travel with the deck, export to PowerPoint as hidden slides, and are skipped when presenting.

| Kind | `data-role` | Holds |
|---|---|---|
| Planning | `backstage-plan` | One row per presented slide: its act, section, move and clock time, with the beats placed and the stage directions. Then the minutes per section, the clock time of the first solution, the short cut, and whether the spine is provisional. |
| Stories | `backstage-stories` | The stories per section, each named in a few words with its point. |
| Debate positions | `backstage-debate` | The positions the room may hold, each with its strongest form and the answer. |
| Numbers to know | `backstage-numbers` | Every number in the talk, with its spoken form and its source. |
| Sources | `backstage-sources` | The full references behind the talk. |

    <section data-role="backstage-plan" data-hidden data-hidden-src data-screen-label="Planning">
      <h2>Planning</h2>
      <table>
        <tr><th>Slide</th><th>Act</th><th>Section</th><th>Move</th><th>Clock time</th><th>Beats</th><th>Directions</th></tr>
        <tr><td>1</td><td>1</td><td>1. You are here</td><td>confirm</td><td>0:00</td><td>opening move, shared problem, frame</td><td>pause after the opening line</td></tr>
      </table>
      <p>Section 1 runs 6 minutes, keep tight. First solution at 12:00 of 30:00. Short cut: drop the open loop, then the second demo.</p>
    </section>

- **Every backstage slide carries all three attributes:** `data-hidden`, `data-hidden-src` and `data-role="backstage-<kind>"`. An evaluator treats `data-hidden` alone as not hidden, and reads the role to grade the planning slide.
- **The charter and terms slides count as backstage, and keep their places** (the charter at position two, the terms after it). They keep their own `data-role` values and are the one exception to the `backstage-*` rule.
- **Write only the kinds the deck needs.** Every talk has a planning slide; the other kinds are added when they carry something.

## Design rules

**Judge every slide as a first-time audience member would, and make every word, mark and model earn its place.** `/draft-eval` grades these when it is installed; hold a revision against them before the reader sees it.

- **A title states the slide's takeaway, in plain words.** It says what the audience should conclude, the one thing they would repeat to a colleague, never a compressed summary of the evidence on the slide. Test it: read the title alone; if it needs the chart to make sense, or packs several findings into one clause, rewrite it as the conclusion. The evidence and its caveats go on the slide, in the notes and in the sources field.
- **Words.** A first-time reader takes the point with nothing to guess. A question or label makes sense without the speaker. List items share one form; questions in a sequence share one polarity. A non-plain term is introduced early, visually, with a metaphor or example, then may be reused, ideally with context clues. A loaded word ("kill") has its object in view.
- **Economy and authority.** Every word and element serves the message: no meta-commentary, reading instructions or "this, not that". The slide states the position plainly; no hedge on its face. A text-heavy slide moves its story to the speaker notes.
- **Sources field.** Sources, limits and "not tested" caveats go in `#slide-sources`, never in the spoken note (`reference/authoring.md`, *Sources field*).
- **Cite on the slide too.** Every slide that shows a number or a study carries a short source label on its face (author or organisation and year, for example "Brynjolfsson et al., 2025"), small and consistent in position across the deck. The full reference and its limits stay in the sources field and the references slide.
- **Shape.** Name the shape of the idea, then draw it: a journey is a map, a spread a curve, a filter a funnel, a ladder shows every rung. Draw it true to the thing (contours never cross, paths wind) and recognisable at a glance, never a photo-real imitation.
- **Encodings.** Every colour, line, circle and position means something the slide or notes make clear. Use the fewest encodings the story needs. Nothing the idea needs is cut off. A chart says what it measures, for whom, and its takeaway; a recommendation says what to do and when, set apart from the findings.
- **Frameworks.** One model per idea. Ids use a letter that stands for something and appear wherever the item does. Each framework has one look, used identically everywhere and unlike every other framework's.
- **Devices.** One device per slide, varied across the deck; curiosity counts. Narrative beats strict flow, and a case may sit in the notes.
- **Sequence.** The background changes between sections, not between every slide; inside a section, flip one only where the reader named two neighbours as too similar. A morph pair shares one background, because it is one idea moving, and on a morph the rest of the slide waits until the travellers land (the runtime does this). Mark with `data-morph-lead` anything the reader must see before the shapes move, such as the outline a shape leaves behind; key anything that should hold still through the morph, such as shared axes, with one `data-morph` on a wrapper. A removal the reader asked for once is not a licence to remove a related element later. A slide that carries several parts reveals them one click at a time, in teaching order.
- **Tables** pad every cell on both sides, so no text sits flush against a neighbouring cell's fill. It is the standard table style (`slides/deck.css`), not a per-deck fix.
- **Icons** come from one consistent, recognisable set across the deck, or are drawn in the deck's own illustration style, never drawn ad hoc.
- **Evidence** is current: an evidence slide uses this year's data where it exists, with each figure's limit in the sources field. A deck that reuses another deck's material carries that deck's references and research with it.
- **Journey.** Every slide's job in the journey is visible: a close-up says which item it belongs to, and an evidence slide says what it proves.
- **Protect what works.** Praised elements go on `keep.json` beside the deck; a rewrite that removes one says why. A change marked worse is reverted first, then the new idea is applied. Fix the pattern across every slide, not only the slide flagged.

## Every slide carries a visual, and the best one is the metaphor

**A deck is a visual medium. Before writing any slide, find the visual metaphor for its main point, then decide how to show it.** Text-only slides are the exception, and each one needs a reason.

For every slide, answer four questions in the generator, as a comment above the slide:

- **What is the one point?** One sentence.
- **What is its visual metaphor?** A protest crowd for objections, a seesaw for a shift in weight, a dial for degrees of autonomy, a road for a journey, a stamp for a verdict.
- **How does it move, and when does it settle?** One sentence on what the motion says, or `Motion: none`, and the settle time. Emit the sentence as `data-motion` on the section, so `/draft-eval`, when installed, can score it.
- **How can we show it?** Choose the highest rung that is feasible:
  1. **The content sits inside the metaphor.** The objections are the words on the protest placards; the cheap work and the precious work sit on the two ends of the seesaw; the four levels of autonomy are the marks on the dial. This is the goal.
  2. **An illustration** that carries the metaphor, with the text beside it.
  3. **An infographic or chart** that shows the number's shape: a falling line, a pair of bars, a scale comparison. A number that changes over time is shown as a chart, never as a sentence.
  4. **A symbol or icon** that marks the idea.

  Text alone is the last resort, and only when a visual would add nothing.

- **One visual per slide, for its main point only.** If a slide makes two points, illustrate the main one and leave the other as text. A second visual competes with the first and turns the slide into clutter.
- **A visual must aid comprehension or add joy.** An icon placed because the space looked empty does neither. Section dividers and closing lines usually need no visual: a strong sentence stands alone.
- **Icons come from the kit's icon style; with none, one stock set such as Lucide, named in the sources field.**
- **Never use generic person pictograms** (a circle head floating over a shoulder arc, as in stock isotype charts). Show people with the kit's person icon if the kit has one; otherwise use the deck's illustration style, never a stock person icon. Or show the count another way.
- **Never use the left-border card** (a box with a coloured stripe down its left edge and rounded corners). It is the most over-used pattern in generated slides. A cell or callout that needs separating takes a background fill alone.
- **Illustrations follow the active kit's style (`rules.md`); with none, choose one style and hold it across the deck.**
- **People in illustrations represent men and women in balance across each deck.** Check the cast before rendering a new drawing, and choose the person's gender to keep the deck balanced. A drawing that must show a specific role (a customer) makes that role readable from what the person holds or does, not from a label.
- **Charts show what the data says, and only that.** Plot only the points the source gives. Label every value, and say on the slide when a line joins only two measured points.
- **A chart explains itself.** It says what was measured, for whom, compared with what, and in what unit, in plain words on the chart: "increase in customer issues resolved per hour after agents got the assistant", never a bare "14%". Each bar or line names the group it shows. If a first-time reader could misread who got the treatment or what the percentage is of, the chart is not finished.
- **Every movement means something, and foreground movement settles by 7 seconds (design for 5).** A placard that rises from below, a bar chart that climbs, numbers that shake in proportion to how unreliable they are and then go still. After the settle point the audience, or the video edit, comes back to the speaker. Subtle loops that mean something (a blinking cursor on a live log, a slow drifting sky) may run for the whole slide, marked `data-ambient`. `index.html?motion` reports when each slide settles and flags late motion and unmarked loops. The settled frame must make the point on its own, because print and reduced motion show only that frame.
- **Living illustration: one hero picture per deck may breathe.** When a slide's point is a person or a place that should feel present (someone looking ahead, a scene where time passes), split its finished illustration into a layer stack with `bin/deck layers <deck-dir> <flat-image> --name <stem>`. Nano Banana 3 returns four layers (sky, far ground, near ground, character), the command checks that they rebuild the picture, and it prints the markup to paste. A split that fails the check prints the flat image markup instead: use that. The flat must be at a size Nano Banana 3 returns (1344 x 756 for 1K, 2720 x 1530 for 2K): the command picks the quality from that size and refuses, before any paid call, a flat at any other size or a `--quality` that does not match it. It costs about US$0.20 per split (an estimate) and needs `gen-image`. `--blink` adds a closed-eyes overlay that is kept only when the change is small and on the head (about US$0.05 per try, two tries at most); look at the before and after sheet it writes before you keep it. The layers drift and the character breathes and sways while the slide is on screen; print, `?export` and reduced motion show the flat picture. Never add `data-parallax` inside a stack. The steps and the motion rules are in `reference/authoring.md` (*Living illustration*).
- **Carry the audience across when the next slide continues the same world.** Morph the element that continues, pan a keyed background layer across one scene, or zoom into a detail, on a linked pair. On a pushed change, `data-parallax` lets a far layer drift slower than the slide. Use `data-build` for one item per click (see `slides/README.md`). The rules, a table of metaphors and their matching motion, and worked examples are in `reference/motion-and-metaphor.md`: read it before planning a deck's visuals.
- **Content sits centred between the slide heading and the footer.** When a slide loses content (notes moved off it, a column cut), re-centre what is left rather than leaving a hole underneath. `?audit` enforces it: a BALANCE line means one side has more than 120px more empty space than the other. A layout that is top-aligned on purpose, such as a reference list whose pages must line up, carries `data-balance="off"` on its section.
- **A click always lands what is still playing, then does its own work.** The runtime finishes every running animation and transition on the slide at its end state before a click builds or moves on, as PowerPoint does, so a presenter who clicks ahead never waits for an earlier animation to catch up. Never build motion that depends on finishing on its own clock (a timer, an `animationend` handler that starts the next step): it must survive being fast-forwarded. One click is one sequence: give builds that belong to one click the same `data-build="<key>"` and order them with `transition-delay`, rather than spending a click on each part.
- **Aim for a visual on nine presented slides in ten, and about 25 words or fewer on a slide that is not doing technical heavy lifting.** A technical slide states its rule in one line and puts the detail inside an artefact (a log, a scorecard, a label) that arrives on the next click.
- **Illustrations hold a consistent style across a deck** (one illustrator, one set of recurring characters). One hero image per deck may break the style when the moment calls for it, for example a full-slide image at the turning point. Name in the attribution the model that drew them and how (for example, "Nano Banana 2 drew the illustrations from two reference drawings"); "AI-generated" alone is not enough.

**Icons in a row.**

- **Icons in a row share one height**, measured on the drawn ink, not on the padded square.
- **Each icon and its label are centred in their column.**
- **Labels are top-aligned**, so every label in the row starts on one line whatever the icon above it.
- **A sequence uses arrows in the deck's icon style between its steps**, never plain stroked arrows.
- **A way-to-deploy card, or any framework card, uses an illustration, never an icon.**

## Every word on a slide earns its place

**Add text only when it adds value, never to fill a slot in the template.** A footer, an
eyebrow, a subtitle or a caption that restates the headline, labels the device or narrates the
slide is noise. It competes with the content and makes the slide harder to read.

- **Footers carry the page number and nothing else.** No footer strapline, tagline or summary.
- **Before adding any secondary line, ask what the reader loses without it.** If the answer is
  nothing, leave the space empty. Empty space is a design choice, not a hole to fill.
- **Space freed by removed text goes to the content**, for example larger illustrations.

## The review layer

`peakstate-brief` gives a document selection comments and a Copy-responses payload.
This does the same for a **slide deck**: select text on a slide, write a note,
hit Copy, paste the JSON into chat. The payload says which build was reviewed
and where every note belongs, so no other context is needed.

- **Present hides comment highlights automatically.** Open and answered comments stay hidden across clicks and slides. Leaving Present restores the reader’s highlight setting on the current slide. To update an existing deck, replace its copy of `deck-comments.js` with the file in `assets/`.
- **Comment panels scroll internally and never run past the viewport.** Every popover, thread and comment list caps its height to the window, less the bar, and scrolls inside itself, so the last comment and its reply box are always reachable.

## Detached presenter notes

The **Detach notes** icon at the right of the mini toolbar opens or closes the presenter window in review and Present. Move the pointer to reveal the toolbar. The icon turns gold while notes are open. **Notes → Detach** opens the same window.

- The main stage stays the only authority. The window's Back, Next and keys call the stage (`next()`, `prev()`, `key()`), and its prediction comes from the stage's own `peek()`, the same calculation a click uses.
- Type a percentage or use **A−**, **A+** and **Reset** for text size. Select **Edit** to type directly in the presenter window. Changes save as you type. **Done**, Escape or Command/Ctrl+Enter returns to navigation. Close the window to return to the docked panel. The window previews the current slide and the next click.
- With multiple displays, allow window management in Chrome. The deck centres notes on a different display. It remembers the last window position and dimensions and checks the slides’ display again on each open. If the saved position is on the slides’ display or no longer fits, it centres the window on another available display.
- When Chrome reports one display, the popup opens there. Share the slide window alone. If the browser cannot confirm placement on a second display during Present, move the covered window to your notes display and press **Show notes here**. A browser can leave native fullscreen when opening a popup. Present keeps the review controls hidden.
- Text size and the Sources toggle live in `deck-presenter-prefs`. Window position and dimensions live in `deck-presenter-window`. Neither record enters the review payload.
- **Upgrade a deck made before this feature.** Copy the new `deck-comments.js` over the deck's copy, and copy the new `deck-stage.js` over the deck's copy if the deck never customised it (diff it against the previous skill version first). Do not touch `deck-tools.js` or the generated `index.html`. A deck with an old `deck-stage.js` still works: Detach says to update it.

## Illustrated mode

A deck of drawn pictures with live text on top and cut-out objects that move. **Drawn mode (HTML,
CSS and SVG, no image calls) stays the default; use illustrated mode only when the user gives an
image budget.** `bin/deck init <folder> --illustrated [--cap <usd>]` opts in (default cap US$15).
The pipeline: evidence, `concepts`, `contact`, `select-brief`, `final`, build, `etch`, audit; each
image costs about US$0.05, a mask edit US$0.05 to US$0.20 a slide. Read
`reference/illustrated-mode.md` before starting: it has every command, cost, exit code and rule.

**Delivery checks for an illustrated deck:** `bin/deck check-layers` passes, `?audit` is clean
(`LAYER FAIL`, `LAYER STALE` and `PROVENANCE` all count), `?motion` is clean, and the click sheet
(`bin/deck sheet`) was run and looked at. A pass on the layer checks does not prove a cut is
complete.

**The provenance block is the default on every references slide**, small under the list, with its
Attribution and Accountable lines from the kit's `author.json` (`bin/deck provenance`).

Never morph a word only because it repeats: key `data-morph` only on the same object on both slides.

## Install it into a deck


One file, no dependencies, no build step.

    cp <skill>/assets/deck-comments.js <deck-folder>/

Then, in the deck HTML, after the deck script:

    <script src="deck-comments.js"></script>

And in `<head>`, the meta tags — **this is the part that makes the payload
self-sufficient**, so do not skip it:

    <meta name="deck-file"        content="path/to/deck.html">
    <meta name="deck-source"      content="path/to/generator.py">
    <meta name="deck-build"       content="2026-01-01T00:00:00Z">
    <meta name="deck-build-hash"  content="<12 hex chars>">
    <meta name="deck-round"       content="first-cut|comment|re-outline">
    <meta name="deck-resolutions" content="path/to/review-resolutions.json">

- `deck-file` — the deck, repo-relative.
- `deck-source` — the file to EDIT. On a generated deck that is the generator,
  never the emitted HTML. Same value as `deck-file` when the deck is hand-written.
- `deck-build` — UTC timestamp of the build.
- `deck-build-hash` — a short content hash of the slides. It is what lets Claude
  notice that the deck moved after the comments were written.
- `deck-round` - the round type of this build: `first-cut`, `comment` or
  `re-outline` (see "Name the round"). Write it on the line after
  `deck-build-hash` and update both on every build, because a check reads the
  two together.
- `deck-resolutions` — where the ticked-off comments live. See below.
- `deck-url` — optional: where the deck is published. Written by the publishing
  step, not by hand, and carried into the payload as `deck.url`
  (`reference/the-payload.md`).

A generator should emit all of them except `deck-url`. In Python:

    import hashlib, datetime
    body = ''.join(slide_html) + ''.join(speaker_notes)
    build_hash = hashlib.sha256(body.encode()).hexdigest()[:12]
    build_at = datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
    round_type = 'first-cut'  # or 'comment' or 're-outline', set per build

## Slide numbers are one numbering

**While reviewing, every counter shows a slide's position in the deck, hidden slides included**,
so the number on the footer is the number in the bar and in the payload. Only presenting, print and
export count the slides shown. See `slides/README.md`, *Slide numbers*.

## Ticking comments off


Across rounds, the expensive mistake is re-reading comments already dealt with.
So Claude ticks them off, and the deck shows it.

Keep a `review-resolutions.json` beside the deck:

```json
{ "resolutions": [
  { "at": "2026-01-01T09:15:22.100Z", "status": "addressed", "build": "84c3ea6ae5e8",
    "note": "Reworded to say what the figures count." },
  { "at": "2026-01-01T09:18:04.900Z", "status": "question",
    "note": "Needs a decision before I can act." }
] }
```

`status` is `addressed`, `wontfix` or `question`. `note` is the reply to the
reader. In the list, an answered comment opens as a thread, as in peakstate-brief:
**You** (the comment), **Response** (the `note`), each follow-up, then a
**Continue the conversation** box. **Edit original** sits beside it. The same
thread opens on the slide: an answered highlight stays painted as a dotted gold
underline, and an answered slide comment keeps **Slide comment** lit, so
clicking either one opens the conversation where the comment was made.

**A thread shows one Save at a time.** Editing a follow-up hides the
**Continue the conversation** box and its Save until the edit is saved. The
follow-up being edited carries its own primary **Save** button in the accent
colour, never a text link. Once it is saved, the reply box comes back.

**Cmd+S (Ctrl+S) sends, wherever focus is.** When a delivery helper adds a
**Send** action beside Copy, it binds the key on the window in the capture
phase. A review-layer text box stops keystrokes from reaching the deck, so a
listener lower down never sees the key and the browser opens its own Save Page
dialog. An editor that uses the key itself calls `preventDefault`, and the
helper then skips the send.

**A send result is a notification, never a control.** The confirmation is a
toast: an icon and plain text, below the bar, with no button shape, no border,
no hover state and no pointer events. It fades after a few seconds.

**A follow-up reopens the comment.** Whatever its status, a comment with a
follow-up the answer has not covered counts as `new`, so it travels in the next
Copy with `follow_up[]` beside `resolutionNote`. To answer it, rewrite `note` so
it covers the follow-up too, and set `seen` to the number of follow-ups it now
answers:

```json
{ "at": "…", "status": "addressed", "note": "The answer, now covering the follow-up.", "seen": 1 }
```

**The file is always `{"resolutions": [ … ]}`, a list, appended to each round.** One entry per
handled comment, with the comment's `at` copied exactly, `status`, `build` and `note`. Never
rewrite it as an object keyed by `at`: an older runtime drops every reply, the reader sees no
answers and cannot add to the thread. Process every round the same way, so each comment builds a
thread: the reader's comment, your reply, their follow-up, your next reply with `seen` raised.
Answer a follow-up with a NEW entry for the same `at`, `seen` set to the number of follow-ups it
answers, and a note that answers only the follow-up. Never edit the earlier entry. The runtime
shows each reply straight after the follow-up it answers, so the thread reads in order.

The build embeds this file as a JSON block the runtime reads:

    <script type="application/json" id="deck-resolutions"> …the file… </script>

**Entries are keyed by the comment's `at` timestamp, not by an id, and that is
the whole trick.** Editing a comment rewrites its `at`, so the resolution stops
matching and the tick falls off by itself. A comment the user reconsiders comes
back as `new` without anybody having to remember to clear anything.

In the payload every comment then carries `status`, `addressedInBuild` and
`resolutionNote`, and the top level carries `openCount`. In the list, an
addressed comment is dimmed and stamped; its highlight stops being painted; and
the count badge reads `open/total`.

**Work only `new` and `question`.** Do not redo `addressed`, and do not report
on it — the user has read that round already.

## Branding on and off

The reader can hide the branding on every slide: the branding control in the bar, or **Show
branding** in the overview. It is a view setting, saved with the deck's other review state.

The toggle only puts `deck-nobrand` on `<html>`. **What counts as branding is the deck's own
call**, so a deck opts in by styling it:

    html.deck-nobrand .ft .brand,
    html.deck-nobrand .brandmark { visibility: hidden; }

A deck that never wrote that rule ignores the toggle, which is the right failure: this layer does
not get to guess which marks are yours.

## The control surfaces

Two rules hold across the bar and the overview, and a change that breaks either is a defect.

- **Icons are inline SVG, never emoji.** Emoji render differently on every platform, carry a
  colour nobody chose, and sit at whatever weight the font decides. Every icon comes from the
  `ICON` map in `deck-comments.js` and carries `data-icon="<name>"`, which is also how a test
  asserts which state is drawn.
- **A toggle's label says what turning it on does, and never changes.** `Show starred only`,
  `Show hidden slides`, `Show branding`. Whether it is on lives in `aria-pressed`, not in the
  words. A label that flips between "on" and "off" makes the reader work out which state the
  words are describing.

The bar rests at 62 per cent opacity and wakes on hover or keyboard focus. Per-tile controls in
the overview appear on hover or focus only, so the grid reads as slides rather than as a wall of
buttons. The status strip under a tile is drawn only when it has something true to say.

## Companion files

Open one when its line is true of the work in front of you; never preload them.

| File | Read this when |
|---|---|
| `reference/the-payload.md` | A payload has come back and you are working it, or you are changing what one carries |
| `reference/the-overview.md` | You are working on the overview, the bar, or the keyboard |
| `reference/identity.md` | Slides moved or were renamed, or the deck has states |
| `reference/authoring.md` | You are writing or generating the deck itself |
| `reference/moments.md` | You are building or reviewing a deck's moments: the planning slide, demos, the S.T.A.R. moment, the optional confession, the offer or the close |
| `reference/motion-and-metaphor.md` | You are planning, building or reviewing a deck's visuals, animation, transitions or camera moves |
| `reference/illustrated-mode.md` | The user gave an image budget, or the deck has drawn art, cut-outs, layers or `deck.json` |
| `reference/internals.md` | You edited `deck-comments.js` and need to know what must still hold |
| `reference/powerpoint-export.md` | You are exporting to PowerPoint, changing the exporter, or a deck came back from it wrong |
| `reference/setup.md` | The config folder does not exist on a deck request, or the user asks to change or add a brand kit |
