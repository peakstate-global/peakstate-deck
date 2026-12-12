---
title: Living slides from Nano Banana 3 layers
head-title: Living slides: subtle parallax and character loops in peakstate-deck
brief-id: nb3-parallax-grill-2026-12
eyebrow: Grilling round · peakstate-deck · 12 December 2026
sub: Five decisions before the parallax and character-loop work becomes tickets for a /driver run in peakstate-deck.
---

## Answers

What does this run build?
: A Nano Banana 3 engine in gen-image that tries a layer split (unproven: the first ticket tests it, and a failed split leaves the flat image), an idle depth drift and three character loops in the deck runtime, one authoring step, and the checks.

What is already decided?
: Loops are opt-in per slide, marked `data-ambient`, and stop in print, `?export`, `?audit` and reduced motion, where the stacked layers show the settled frame.

What do I need from you?
: Five answers, Q1 to Q5. Each has a recommended answer, so "all as recommended" is a complete reply.

## Contents

# The call

The recommended plan is five tickets that ship slow time-based drift and breathe and sway loops, plus blink if its check passes, with the layers split once at authoring time and kept as stacked pictures in PowerPoint. The run costs about US$1.50 of image calls (estimate) against a US$3 cap, and it buys slides that feel alive behind the speaker without any motion the room has to watch.

## Definitions :: the five words the questions turn on

:::html
<p class="defs-h">Used here</p>
    <div class="defs-in">
      <div class="term">
        <h4>Layer</h4>
        <ul>
          <li><span class="k">In this brief</span> one full-slide transparent PNG (sky, far ground, near ground or character). Stacked in order, the layers rebuild the flat illustration.</li>
        </ul>
        <div class="foot">Bears on Q2 · Q3</div>
      </div>
      <div class="term">
        <h4>Idle drift</h4>
        <ul>
          <li><span class="k">In this brief</span> a slow loop that moves each layer a few pixels while the slide is still. Nearer layers move further, so the scene reads as deep.</li>
          <li><span class="k">Watch</span> the existing <code>data-parallax</code> moves layers only during the push between slides. Idle drift is new.</li>
        </ul>
        <div class="foot">Bears on Q1</div>
      </div>
      <div class="term">
        <h4>Ambient loop</h4>
        <ul>
          <li><span class="k">In this brief</span> an animation that runs for the whole slide and is marked <code>data-ambient</code>, so the <code>?motion</code> audit counts it as intended and a click never fast-forwards it.</li>
        </ul>
        <div class="foot">Bears on Q1 · Q4</div>
      </div>
      <div class="term">
        <h4>Settled frame</h4>
        <ul>
          <li><span class="k">In this brief</span> what a slide shows with all motion stopped. Print, <code>?export</code> and reduced motion show only this frame.</li>
        </ul>
        <div class="foot">Bears on Q2</div>
      </div>
      <div class="term">
        <h4>Mask edit</h4>
        <ul>
          <li><span class="k">In this brief</span> a Nano Banana 3 call that repaints only the white area of a mask image and keeps the rest. Used to draw a closed-eyes version of a character.</li>
        </ul>
        <div class="foot">Bears on Q4</div>
      </div>
    </div>
:::

# What is already true

The run builds on two motion features the deck already has, and on a layer split nobody has called yet.

## The deck runtime today :: what exists, read this turn

- **Push parallax exists.** A layer marked `data-parallax="0.3"` moves at 0.3 of the slide's speed during the push between slides, on the CSS `translate` property (`slides/deck-stage.js`, the `parallax` function). It does not move while a slide is still.
- **Ambient loops exist.** A click fast-forwards every finite animation on the slide and leaves loops running (`_advance` skips any animation whose end time is infinite). The `?motion` audit flags a loop outside `data-ambient` as a problem and counts one inside it.
- **The PowerPoint exporter already places every `<img>` as its own picture**, at its laid-out position (`slides/export-pptx.py`, the `add_picture` calls). A stack of four layer images exports as four stacked pictures with no new code.
- **gen-image has no Nano Banana 3 engine.** Its models table stops at `nb2`, and `--ref` takes only a public URL. A local illustration needs an upload step first, and the skill does not say how. The first ticket finds out.

## The layer split is unproven :: the first ticket proves it

Evolink's documentation says one request returns several images when the prompt asks for layers. No one has made that call. The first ticket makes one call, about US$0.20 at 2K for four layers (estimate), and checks three things: how many images return, whether each has a real alpha channel, and whether the stack rebuilds the original. If it fails, the run stops there with a report, and the runtime tickets still ship on hand-made layers.

The Spark app is planning the same split for its own canvas in a parallel thread (`spark:to-driver:nano-banana-3-layers`). The two runs share the probe result, not code: Spark has its own Evolink adapter.

# Decisions I made

These are mine to make, so I made them. Comment on any you disagree with.

## What I decided without asking :: amplitudes, scope, test deck

- **Opt-in per slide.** Nothing moves unless the author writes the layered markup. Existing decks do not change.
- **Drift size.** At most 8 px at `data-depth="1"`, scaled down by depth, on a 24-second sine, each layer out of phase with the next. CSS custom properties hold every number, so a deck can tune it.
- **Character loop size.** Breathe: scale 1 to 1.01 over 4.5 s. Sway: under 0.6 degrees about the feet over 7 s. Both are the handoff's numbers or inside them.
- **Where loops stop.** Print, `?export`, `?audit`, reduced motion, and a hidden browser tab. Review mode keeps them, because that is where you judge them.
- **The test slide.** A new demo slide in `slides/example.html`, drawn fresh with Nano Banana 3, so the run needs no upload to prove the split. The upload path is then tested on one existing illustration.

# Your decisions

Five questions. Each says what yes costs and what it buys.

## Q1 Should idle drift follow only time, or also the pointer? :: pointer-follow

My assumption: time only.
If wrong: one more ticket fragment (about half a day of agent time) adds a pointer offset on a laptop, off on touch screens and in presenting mode.

Pointer-follow moves the layers a few pixels toward the mouse. On a projector the room never sees the pointer, so it adds nothing there. On your laptop it moves the scene each time you reach for the trackpad, which pulls your eye while you present. The benefit is a "live" feel when someone reads the deck alone in a browser, which is perhaps one deck in five (my estimate).

a) Time only. **Recommended**: no cost, and nothing reacts to the presenter's hand.
b) Time plus pointer, only when reading alone (not presenting, not touch).

## Q2 In PowerPoint, should the layers stay as stacked pictures or flatten into one? :: PowerPoint export

My assumption: stacked pictures, shown at their settled frame.
If wrong: a compositing step in `export-pptx.py` flattens each stack to one PNG, about one ticket fragment.

PowerPoint gets no motion either way: the export carries only the settled frame. Stacked pictures cost nothing, because the exporter already places each image, and they let you move or delete a layer in PowerPoint. The risk is a clumsy click selecting the sky instead of the slide, which happens on perhaps one edit in ten (my estimate). One flat picture is tidier to edit and cannot come apart, but it costs new code and loses the layers.

a) Keep them stacked. **Recommended**: no new code, and layers stay editable.
b) Flatten into one picture.

## Q3 Should the split happen once at authoring time, or on every build? :: when to split

My assumption: once, at authoring time.
If wrong: `build.py` gains a network call and a key, and every rebuild can change the layers.

An authoring-time split writes the layer PNGs into the deck folder once, about US$0.20 per illustration (estimate). Rebuilds are free and the same every time, and the deck works offline. An on-demand split costs that US$0.20 on every build, needs the Evolink key wherever the deck builds, and can return different layers each time, so a slide can change after you approved it.

a) Once, at authoring time, cached in the deck folder. **Recommended**: free, repeatable rebuilds.
b) On every build.

## Q4 Should the blink loop be in this run? :: blink

My assumption: yes, as the last ticket, behind its own check.
If wrong: the run ships breathe and sway only, one ticket shorter, and blink waits for a later run.

A blink needs a second picture of the character with closed eyes, drawn by a mask edit, about US$0.05 per character (estimate). The risk is that the edit shifts pixels outside the eyes, so the face jumps for 120 ms on every blink. I put that chance at one in three on the first try (my estimate). The ticket checks the two pictures match within 2 px outside the eyes. If they do not, it ships without blink and says why. A blink is the strongest "this character is alive" cue of the three loops.

a) Include blink, behind the 2 px check. **Recommended**: strongest cue, with a safe fallback.
b) Breathe and sway only this run.

## Q5 How much may the run spend on image calls? :: spend cap

My assumption: a US$3 cap.
If wrong: the run stops at the cap and reports what it did not finish.

The calls the run needs: the layer probe (about US$0.20), the demo illustration and its split (about US$0.25), one existing illustration split through the upload path (about US$0.20), and blink edits (about US$0.10). That is about US$0.75, and I double it for retries to about US$1.50 (all estimates). A US$3 cap leaves room for a failed probe to try a second prompt. A US$1 cap risks stopping the run mid-ticket.

a) Cap at US$3. **Recommended**: twice the estimate, with retry room.
b) Cap at US$1.

## Provenance :: who drafted this and from what

Attribution
: Drafted by Claude (Opus 5.5) in Claude Code with the peakstate-brief skill, from the Spark thread's handoff and a read of `slides/deck-stage.js`, `slides/export-pptx.py`, `reference/motion-and-metaphor.md` and the gen-image skill this turn.

Accountable
: Andrew Ramsden decides Q1 to Q5. Prices are the handoff's measured figures for one image; every layered and edited price is an estimate until the first ticket bills one.

Limitations
: The layer split has not been called, so every figure for it is an estimate.

References
: No external sources. Evolink prices are as measured by the Spark thread on 12 December 2026.
