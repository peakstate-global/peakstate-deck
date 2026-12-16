# Motion and metaphor

**A deck carries its meaning in pictures and movement, and the words are the last resort.** Every
presented slide has a visual that shows its one point. Every movement on a slide says something
about that point. The foreground movement settles within 7 seconds, so the room (or the video
edit) comes back to the speaker. Subtle background loops may run for the whole slide.

Read this when you plan, build or review the visuals and motion of a deck. The worked examples come
from a workshop deck on AI hallucination and provenance (34 presented slides), which is the
reference standard for how visual a deck should be.

## The visual budget

- **Every presented slide carries a visual.** Aim for nine slides in ten. A text-only slide is a
  title, a pull quote from an authority, or a section line, and the generator comment says why it
  has no picture.
- **A non-technical slide carries about 25 words or fewer.** In the reference deck, the story slides
  carry 7 to 24 words: 7 and 8 on the cartoons, 11 to 14 on the cat sentence, 24 on the
  illustration of the pit under the stage. The speaker notes carry the
  rest.
- **A technical slide may carry more words, but they sit inside an artefact.** A citation panel, a
  decision log, a terminal, a scorecard, a food label, a sign-off card. The slide states the rule in
  one line, and the artefact arrives on the next click (`data-build`). In the reference deck, six
  slides of 126 to 216 words work this way, and each one reads as a picture of the thing, not as a
  paragraph.
- **A visual is explained in the speaker notes, never on the slide.** A pun, a callback, a
  label or a colour that needs words gets them in the notes, where the speaker picks them up. Do
  not add a caption, legend or label to the slide to satisfy a reviewer or a grader.
- **Vary the kind of visual across the deck.** The reference deck uses line-art illustrations, a
  single-panel cartoon, a ranked chart, an object (a riveted black box), a dictionary entry, a
  rubber stamp, mock artefacts and big numbers. No two neighbouring slides use the same kind.
- **Plan the metaphors as a set.** A metaphor can come back later as a callback. In the reference
  deck, a recurring illustrated character carries the metaphor: early on it sorts valuable items
  from rubbish in a pit, and at the close the same character sorts them again on a conveyor. The
  problem board has the kit's accent colour on its top rules and the answer board has the same
  tiles with the accent colour on its rules, so the palette echoes the callback.

## Motion rules

- **Every movement means something.** Before you add a movement, write what it says in one
  sentence. If the sentence is "it looks lively", delete the movement.
- **Foreground motion settles by 7 seconds after the slide arrives, or after the click that
  started it. Design for 5.** Foreground motion is anything that draws the eye: an entrance, a
  morph, a chart drawing, a stamp, a shake. After the settle point the foreground is still. On
  stage the audience looks back at the speaker. In a video edit, the settle point is where the cut
  goes back to the speaker.
- **Subtle loops are welcome when they mean something.** A blinking cursor says the system is
  still live. Slow drifting clouds say time passes. A faint pulse on a node says it is the one in
  focus. A loop is subtle when it is small, slow and low in contrast, so it does not pull the eye
  away from the speaker. Mark the element, or a wrapper, `data-ambient`, which tells the motion
  audit the loop is on purpose.
- **Check it with `index.html?motion`.** The motion audit visits every presented slide and reports
  when its motion settles. A slide that settles after 7 seconds is `LATE`. A loop outside
  `data-ambient` is `LOOP`. Each one is a problem to fix or to mark. It sees arrival motion only,
  not motion that a click build or a script timer starts.
- **Motion slows to rest.** Use an ease-out, a damped shake or a small overshoot that settles. A
  hard stop at full speed reads as a glitch.
- **The settled frame is the slide.** Print, `?export`, reduced motion and a paused video show the
  end state, so the end state must make the point on its own.
- **One motion idea per slide.** Several things can move, but they tell one story, in order. Two
  unrelated movements compete for the eye.
- **State the point, then move.** The rule or headline is on screen before the animation that
  shows it. A morph waits for its travellers to land before the rest of the slide arrives (the
  runtime does this).
- **Move whole things, never text the layout flows around.** A morph that reflows a line looks like
  the layout is tearing. Scale or translate a wrapper instead (`slides/README.md`, *Morph*).
- **The push between slides only says "next".** Save meaningful motion for inside the slide, and
  make the move between slides immersive wherever the next slide continues the same world (the
  next section).

## Immersive transitions

**When the next slide continues the same scene or the same object, carry the audience across
instead of cutting.** The audience should feel they move through one world, not flip cards.

- **Morph the thing that continues.** Link the pair (`data-morph-link`) and key the element that
  carries over (`data-morph="key"`): the stamp word becomes the dictionary headword, the sentence
  passes into the black box. Two or three keyed elements, never the whole slide. A hidden or
  skipped slide between the pair does not break the link, because the presenter steps past it.
- **Pan across one scene.** Key a background layer (a horizon, a landscape, a texture) on both
  slides of a linked pair, placed a short distance apart, and set `data-morph-ms` long enough to
  feel like a camera move. The runtime pans the background first and the new foreground arrives
  when it lands. Keep the shift small (a tenth of the slide width or less) so it reads as a camera
  move, not as a second subject.
- **Parallax for depth.** On a pushed change, mark a background layer `data-parallax="0.3"` and
  it travels at 0.3 of the slide's speed, so far things drift and near things pass. Use the same
  background on neighbouring slides of one section and the push feels like a camera moving
  through one scene. The layer must extend past the slide's top and bottom (`slides/README.md`,
  *Push transitions*).
- **Zoom into a detail.** Key the detail on both slides, small on the first and large on the
  second, with `data-morph-scale`. The next slide is the inside of the thing the audience was
  looking at.
- **Never morph a word only because it repeats.** Key an element when it is the same object on
  both slides. A word that appears twice is two words; joining them sends one slide's text flying
  to a place it does not belong.
- **Keep the immersive move for continuity.** A section change is a real change of place, so it
  pushes or cuts. Immersion between unrelated slides is arbitrary motion.
- **Distant callbacks.** When a later slide answers an earlier one (a problem board and its answer
  board), make them neighbours, or repeat the earlier board just before the answer so the pair can
  morph.

## Camera moves (a recipe, not runtime code)

A camera move makes layers of one scene travel at different rates, so near things go further than
far ones (parallax by scale). The runtime does not ship one: a deck writes it with the Web
Animations API on its own layers. The numbers below come from a 44-slide illustrated deck; treat
them as a starting point and measure your own scene.

**When.** One hero move per deck (the framework slide or the close), and a gentle dolly only where
slides share a scene. Click step-builds carry the rest. A move needs the art split into layers
(`bin/deck layers`, about US$0.16 for a three-layer split at 2K), so it costs money and it is the
motion most exposed to a screen-share's dropped frames. Test it on the receiving screen first.

**Rules for every camera move.**

- Animate `transform` and `opacity` of whole layers, in plate coordinates. Never resize the art.
- Each layer is its own scale about one focus point: far plane least, near plane most.
- Everything lands on the settled frame (`translate(0,0) scale(1)`), which is plain CSS. Going
  back, print, `?export`, `?audit` and reduced motion show that settled frame, with no replay.
- A key press or click during the move finishes every run at once. The presenter is never blocked.
- The move counts as foreground motion: it settles inside the 7 second rule (design for 5), and
  `?motion` must read it as arrival motion. Every camera move stays under seven seconds, the
  close included (see the closing glide below).
- Fall back to the melt when the previous slide is the one that already holds the same art.

**Dolly (the hook slides).** The camera moves forward on one scene. Give each layer a depth `d`
(0 plate, 1 cut-outs, 2 words) and a focus point (`1300 540` in 1920x1080 plate pixels unless the
slide names another). Words arrive by their own family, not by the dolly.

| Part | Out (old slide) | In (new slide) |
|---|---|---|
| Scale | 1 to 1.1 + 0.12 d | 0.9 - 0.06 d to 1 |
| Blur | 0 to 2 + 2 d px | none |
| Opacity | 1 to 0 | 0 to 1 |
| Duration | 620 + 40 d ms, ease-in | 900 + 120 d ms, ease-out, 120 ms delay |
| Origin | the focus point, measured per layer | the same |

**Swoop (one hero slide).** Arriving forward, the camera starts high above the subject and dives
to the composed frame in 2.8 s with `cubic-bezier(.22,.8,.18,1)` and `fill: backwards`.

| Layer | Start (translate, scale) | Duration |
|---|---|---|
| Far (sky, range) | 0, 140 px, 1.35 | 2.4 s |
| Middle (mountain) | -260, 520 px, 2.6 | 2.8 s |
| Near (climbers) | -900, 1400 px, 4.2, opacity 0 until 35% of the move | 3.1 s |
| Haze (paper mist between far and middle) | opacity .95, scale 1.6 to opacity 0, scale 1 | 2.2 s, ease-out |

The title lands as the camera settles (mark it settled 0.5 s before the end). Arriving from a
slide that already shows the same frame, skip the swoop and settle at once.

**Section titles that fly into one part.** Reuse the swoop's layers. Each sits in a rig whose
transform is the settled frame at its own scale about the target (2.2x, or 1.7x where a flag or
summit must stay in frame). The flight takes 1.7 s, the sharp copy is a circle mask over a soft
faded copy, and the focus pulls in during the last 0.7 s. Clip the overscanned layers with
`clip-path` so `?audit` reads no overflow. A 2560 px layer holds up at 2.2x at 1920x1080, so no
close-up needs redrawing.

**A closing glide inside the 7 s gate.** The camera eases out over 2.35 s after a 0.36 s delay,
then a slower 3.9 s glide continues across six planes, each change of scale pivoting at the same
point so the route stays continuous. The last plane ends about 6.6 s after arrival, under the
7 s limit of `?motion`, which has no exemption. If a glide must run longer, cut planes rather
than stretch the clock.

**Counter-metric.** The thing a camera move buys is how alive the deck feels. Its counter-metric is
the seconds of foreground motion after a slide arrives or after a click. If that number rises, the
deck is performing more and persuading less.

## Match the motion to the metaphor

Pick the motion that acts out the idea. These are starting points, not a fixed list.

| The idea | The motion |
|---|---|
| Unreliable, shaky, uncertain | A jiggle whose size scales with the value, damping to rest |
| A verdict, a ruling, a label applied | A stamp that drops large and faint, hits slightly small, settles |
| The same thing becomes something else | A morph: the key element travels to its new role |
| Choices resampled from a set | States of one slide: the old option exits, the new one enters, the anchor stays still |
| Input passes through a process | A morph carries the input across and into the process |
| A trend, growth or drift over time | The line or bars draw in time order |
| A change exposes a failure | One click reveals the new version and turns the failed row red together |
| A rule enforced live | A log that types out, each verdict landing after its line |
| A shift in weight or priority | A seesaw or scale tips and settles |
| Pieces combine into a whole | Parts travel in and lock together |
| Erosion, decay, loss | Fade, crumble or drain, slowly |
| Order from chaos | Scattered items slide into a grid |
| A system still live or watching | A subtle blinking cursor or slow pulse (`data-ambient`) |
| Time passing, a living scene | A slow background drift (`data-ambient`) |
| Time passing in a layered scene | Idle drift: the layers of a `.deck-layers` stack move a few pixels, nearer ones further |
| A person present and attentive in the scene | Character loops: the figure breathes and sways, and blinks now and then |
| Hanging on, waiting, a sign of the times | `mx-sway`: the one cut-out sways a third of a degree on its pin (`--mx-pivot`) |
| Still afloat, not too late, at rest but alive | `mx-bob`: the boat rocks a fifth of a degree and dips 3px |
| A machine or process turning over | `mx-spin` on a flat cog (face on, never a drawn 3D object), its meshing neighbour on `mx-spin-rev` |
| Time ticking away, a clock that keeps time | `mx-spin` on the flat clock hand, `--mx-period: 60s` |
| Time running out, a limited supply | `mx-sand`: grains run through the hourglass neck |
| Small amounts that add up, slow accumulation | `mx-snow`: flakes drift down over the scene |
| Something fresh, hot or freshly brewed | `mx-steam`: three wisps rise off the cup and fade |
| Searching, warning, a guiding light | `mx-sweep`: the beam turns through you, dimming as it faces away |
| Being carried by a bigger force, reacting to it | `mx-follow`: the hands on the wheel answer the lead's motion `--mx-lag` later |
| Moving deeper into one idea | A zoom morph into a detail, or a pan across one scene on a linked pair |
| Travelling through one world | Parallax: far layers drift slower than the slide during the push |

## Worked examples from the reference deck

**The hallucination scatter.** Point: the hallucination rates of the last two flagship models
from each of five makers reshuffle between versions, so no ranking holds. The numbers sit in two
rough columns, deliberately not aligned, coloured gold to sienna by rate. The left column fades in
rank by rank, wavy arrows wipe across (`hwipe`, 1.2s from 1s), then the right column lands. Each
number shakes (`hjig`) with an amplitude proportional to its rate: 92% shakes at ten times the
base, 15% at 1.6. The shake damps to zero, the left column by 5.5s and the right by 7s. The
unreliable numbers behave unreliably, then go still so the speaker can talk over a calm chart.

**The stamp.** Point: the convincing journal page the audience just read was confabulated. The
next slide keeps the page in place (`data-morph-link` with the title keyed on both sides, so
nothing pushes). A rubber stamp drops onto it (`stamp-hit`, 0.55s: scale 1.9 to 0.93 to 1, held
at -7 degrees). Then the stamp word travels (morph key `confab`) to become the headword of a
dictionary entry on the slide after. The verdict lands on the thing you believed, then becomes the
term you learn.

**The cat sentence.** Point: a model picks its next word from probabilities, and even absurd words
stay possible. "The cat sat on the ___" is one slide with six states. The cat never moves. The
word and its percentage drop in (`flash-down`) and the perch the cat sits on slides in
(`flash-left`, 300ms), while the old ones exit. The rule under the blank morphs to each word's
width. The audience watches the model resample.

**The black box.** Point: only the output of a model can be checked. Through a linked pair, the
cat sentence shrinks left, the chosen word crosses right, and a riveted box marked LLM fades in
between them with "???" inside. The same sentence passes through the box.

**The regression scorecard.** Point: re-running fixed test questions on every change catches
drift. The first click shows version 1's scores. The second click reveals version 2 and turns the
failed row red in the same step, so the update itself exposes the regression.

**The fallen sticker.** Point: an "AI was used" label answers none of the reader's questions, and a
food-style label does. A still picture can tell a movement: the sticker sits folded on the floor
below the label, with a smear on the wall where it slid down. Not every story needs animation.

## In the generator

Add two lines to the comment above each slide, after the point, the metaphor and how it is shown:

    # Motion: the numbers shake in proportion to their rate, then go still.
    # Settles by: 7s. Ambient: none.

Write `Motion: none` when the slide is still. A deck where every slide says `none` is a deck that
has not asked the question.

Emit the motion line onto the slide too, so a grader who sees only a screenshot knows what moves
and why. `/draft-eval`, when installed, reads it and scores whether the motion carries the point:

    <section data-motion="the numbers shake in proportion to their rate, then go still">

`data-motion="none"` says the slide is still on purpose.
