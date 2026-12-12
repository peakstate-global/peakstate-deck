# What a deck must do to be reviewable

*Split out of `SKILL.md`. Open this file when its line in that file is true of the work in front of you.*

## Nothing may sit on the footer line


`index.html?audit` fails a slide when any leaf element crosses into the footer
band, alongside the two overflow checks. The footer carries the brand mark, the
slide's own note and the page number, so a chart label or a stray line landing
there reads as a clash and hides attribution in a screenshot. Absolutely
positioned artwork is exempt, because it is meant to run behind.

**"all N slides clean" is still the pass.** A `FOOTER clash` line names the
element and both edges, so the fix is a padding change, not a hunt.

## A slide never describes or narrates itself


**Standing rule for any deck this skill touches.** A slide may carry explanation,
evidence and argument. It may not carry a description of its own layout, an
announcement of what is coming, or a line written only because the space looked
empty.

- Out: *"The same seven tiles, in the same seven places."* *"No solutions on this
  page."* *"Three things we will cover."*
- In: the seven tiles. The reader can see how many there are.

**Narration belongs in the speaker note**, where it is spoken once and never
printed. **Nothing beats vacuous content**: an empty half of a slide is a
composition, a sentence about the slide is noise the room has to read past.

## Every slide reads cold

**A reader sees one slide and nothing before it.** They arrive from a link, a printed
handout, an export, or by scrolling backwards. A bullet that only makes sense after the
previous slide is a bullet that fails for most of the people who read it.

- **A pointer is never the content.** A section number, ticket, migration, commit, id or
  filename is an address. State the substance on the slide and put the pointer in brackets
  after it. "Closed by §3.195" tells the room nothing. "The second gap turned out not to
  exist, because the cost never passes through that account (§3.195)" tells them everything.
- **Every identifier gets a one-clause gloss at first use**, then it goes bare. `gl_rebuild`
  (the job that projects the schedule forward). A deck usually needs the gloss again on a
  later slide, because a slide is not read in order.
- **A bare name is not a claim.** Name the thing and say what it is in the same line.
- **Say the mechanism, not just the outcome.** "The report needs no change" is a headline
  with no evidence under it. Give the reason in the same breath.
- **No em dash.** Use a full stop, a comma clause or brackets.

## Speaker notes


A deck that ships its notes as a JSON block (`<script type="application/json"
id="speaker-notes">`, an array of `{index, note}`) gets an editable notes panel. The
**Notes** button opens it, it follows the slide on screen, an `EDITED` badge marks
a note the reader changed, and **Revert** restores the original. The panel docks at
the bottom or as a right-hand column and the slide shrinks to fit beside it
(`reference/the-overview.md`, *Speaker notes*).

**Notes are a briefing, written by the skill and never by the engine.** Every presented slide's
note carries the five lines in `SKILL.md` ("Speaker notes are a briefing"). The first line gives
the point in quotes and the reason the slide looks the way it does. Move tags, clock times and stage
directions go on the hidden planning slide, never in a note (`reference/moments.md`).

**Only edited notes travel back**, as `noteEdits[]`, each with `slide`,
`slideLabel`, the new `note` and the `previousNote` it replaces — so the generator
can be updated from the same round trip that carries the comments. Unedited notes
are never copied; they are already in the source.

## Narration scripts


A deck destined for slidecast audio can carry a **narration script** per slide,
separate from its speaker note: `<script type="application/json"
id="slide-scripts">`, an array of `{index, script}` — the same shape and the
same keying as `#speaker-notes`, sitting beside it. No sidecar file. A deck's
default narration voice rides as a `<meta name="deck-voice" content="<ElevenLabs
voice id>">` tag, next to `deck-build` and the other build meta tags.

Both are optional. A deck with no `#slide-scripts` block and no `deck-voice` tag
exports exactly as it always has.

`export-pptx.py` concatenates the two into PowerPoint's one presenter-notes
field: the script, a rule, then the note (`SCRIPT:` / `---` / `NOTES:`). A slide
with no script keeps the plain note it always had.

## Sources field


Provenance the presenter may need and never says goes in a third place, apart from the
speaker note and the narration script: `<script type="application/json"
id="slide-sources">`, an array of `{index, sources}`, keyed exactly like `#speaker-notes`.
Sources, sample sizes, limits and caveats such as "the study did not test this" live here,
so the slide states the position plainly and the note stays an instruction to the presenter.

- **The notes panel shows it** beside the note (or under it in the side column, behind **Show sources**), labelled *Sources, not spoken*, read only.
- **The payload never carries it.** It is not a note, so it never rides back in `noteEdits[]`.
- **`export-pptx.py` appends it** to PowerPoint's notes field after a rule, under
  `SOURCES (NOT SPOKEN):`, so the presenter can tell it from the note.
- **`/draft-eval`, when installed, reads it** as the unit's `sources`: a number sourced there counts as sourced.

Optional. A deck with no `#slide-sources` block behaves exactly as before.

## Hidden slides and performance mode


A deck usually carries slides that are not in every delivery. They stay in the file, dimmed, and
never appear when presenting. **Dimming always darkens** (`filter: brightness(.3)`), never a light
wash: a faded-to-white slide reads as a rendering fault, a darkened one reads as switched off.

| Control | Does |
|---|---|
| **&#128683;** | Hides or shows the slide on screen. Dimmed in edit mode, skipped when presenting |
| **&#9654; Present** | Full screen, chrome gone, arrows navigate, hidden slides skipped, Esc exits |

**The generator's marking is the default, not the verdict.** `data-hidden-src` in the markup is what
the deck says; the button is an override on top of it, stored in `localStorage`, and it goes **both
ways**. A source-hidden slide can be shown and a visible slide can be hidden. An override that
happens to agree with the deck is discarded rather than stored, so the state stays readable.

The payload carries both halves:

- **`hiddenSlides[]`** — everything that should end up hidden, each with `inSource` saying whether
  the generator already knows.
- **`visibilityChanges[]`** — only the slides that now differ from the generator, with `from` and
  `to`. This is the list to act on.

**Copy sends a payload whenever anything has changed** — a comment, a rewritten note, or a slide
shown or hidden. Refusing to copy because nobody left a comment is how the other two get lost.

Skipping is directional: the runtime remembers whether the last move was forward or back, so a run
of hidden slides is stepped over the way it was entered rather than trapping the presenter.

## Living illustration

**Use it for one illustration that carries a person or a place the room should feel is present.**
A layer stack drifts slowly and its character breathes and sways while the slide is on screen. It
adds no meaning to a diagram, a chart or an icon, so never split those.

i) Finish the flat illustration first, in the deck's style, as for any slide.
ii) Split it:

        bin/deck layers <deck-dir> <flat-image> --name <stem>

    `--name` is lower-case letters, digits and hyphens. Other flags: `--quality 1K|2K|4K`,
    `--force` replaces an existing stack of that name, `--task-log <file>` passes gen-image's spend
    log through, and `--cap <usd>` refuses the call when the logged spend plus this split's worst
    case (US$0.60 at 1K or 2K) would pass the cap. No 4K price is recorded, so `--cap` refuses 4K.

    **The flat's size sets the quality.** Nano Banana 3 returns the layers at its own size for the
    quality, and the split check needs them at the flat's size. The sizes known so far are
    1344 x 756 (1K) and 2720 x 1530 (2K), both 16:9. With no `--quality`, the command picks the
    quality that matches the flat's size. It refuses with exit 1, before any paid call, when the
    flat matches no known size, or when an explicit `--quality` cannot give the flat's size. Draw
    the flat with nb3 at the quality you want (a 1K flat keeps a stack near 5 MB), or resize it to a
    known size.
iii) Paste the markup the command prints into the slide, set the stack's `width`, and write the
     `aria-label`. The command never edits a slide.

**Cost:** about US$0.20 per split at 2K (an estimate, from one measured split at US$0.202; one at 1K
billed US$0.139).

**What the command does.** It asks Nano Banana 3, through the `gen-image` companion skill, for four
full-canvas layers back to front. It stages everything in a temporary folder inside the deck and runs
the split check in Pillow at native size: four results, each the flat image's size, the first near
opaque, the others with real alpha, and the layers composited in order must rebuild the flat image
(mean difference under 3 and 99.5th percentile under 40, on 0 to 255). Only a passing set moves into
`<deck>/art/`: `<stem>.png` (the flat image, the `data-flat` the PowerPoint export uses),
`<stem>-layer-1.png` to `-4.png`, and `<stem>.layers.json` (hashes, model, task id, billed cost and
the two composite numbers).

| Exit | Meaning |
|---|---|
| 0 | The stack is in `art/` and its markup is printed. |
| 1 | Refused, nothing called: an old deck, an existing stack, a flat at no known nb3 size or a `--quality` that does not match it, no `gen-image`, or the spend cap. |
| 2 | Usage error, such as a bad `--name`. |
| 3 | The split failed the check. The flat `<img>` markup is printed with the reasons; `art/` is untouched. |
| 4 | gen-image failed. The flat markup is printed; `art/` is untouched. |
| 5 | `--blink` found no blink. The stack (new or existing) is in `art/`, its breathe-and-sway markup is printed with the reasons, and no blink was written. |

**A blink (optional).** Add `--blink` to give the character a blink. On a stack already in `art/`,
it adds the blink to that stack with no new split (`--force` replaces an existing blink). It asks
Nano Banana 3 for the character layer with the eyes closed, diffs the edit against the layer (a
channel, alpha included, moved by more than 24; colour hidden under alpha 0 in both is ignored), keeps changed areas of at least 20 px that touch
the character, and crops the edit to their bounding box, so nothing outside the box can jump. The
blink is kept only when the box is non-empty, under 3% of the layer, and inside the top 40% of the
character's alpha box. If the first edit changes too much, one mask edit (white over that head band)
follows; two edits at most, about US$0.05 each (an estimate; one 1K edit billed US$0.035).
**The mask edit is unverified and fails at the API today.** The one real try sent a 1344 x 756
black-and-white mask as `mask_url`, the field and format Evolink's Nano Banana 3 docs name, and got
`invalid_parameters` "Image dimensions out of range". The mask is now a greyscale PNG; no call has
tested that, so expect the mask edit to fail and the plain edit to be the one that counts. A kept
blink is `art/<stem>-blink.png`, recorded in the manifest, and the markup carries its box and a
`--deck-blink-period` between 4 s and 7 s fixed by the stem. **Then look:** the command writes a
before and after sheet (`--blink-check <png>`, by default in the temp folder). Keep the blink only
if the eyes are open in one and closed in the other and nothing else changed; otherwise delete the
`.deck-blink` line, and the character keeps breathe and sway. A `--force` re-split, or a
`--force --blink` that fails, deletes the old `art/<stem>-blink.png` and its manifest entry.

**An old deck is refused.** A deck made before layer stacks has no layer CSS in its own `deck.css`
(the marker `/* deck-layers v1 */`). The command prints the three `cp` commands that copy the engine
in again. They overwrite any edits made to the deck's own copies, so check those first.

**Finding gen-image.** The command looks in `~/.claude/skills/gen-image/`. Set `DECK_GEN_IMAGE` to
another gen-image folder (for example a checkout with a newer version) to use that one instead.

**Motion rules.**

- The first layer is the back plate and never moves. Keep it first, and keep the layers back to
  front: the PowerPoint export with `--layers stacked` follows that order.
- The stack carries `data-ambient`, so `?motion` counts its loops as intended.
- Never put `data-parallax` inside a stack: the layers have no overscan for a push.
- PowerPoint gets the flat picture by default (`--layers flat`). A stack over 12 MB warns at split
  time for this reason.
- Drift and the character loops are in `slides/README.md` (*Idle drift*, *Character loops*).
