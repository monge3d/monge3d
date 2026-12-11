---
title: Animation
command: [animation, animation-movie]
related: [expressions, record, assembly-constraints]
---

# Animation

Moves a part or assembly by driving expressions or constraints over time.

Tools tab > Animation group. Studies are saved with the part.

![The Animation dialog](shots/animation/animation-dialog.png)

## Study

Pick a study in the list, **New**, **Rename** or **Delete**. Set its **Name**, **Frames per Second** and **Duration** in seconds. **Save** keeps the study with the part.

## Tracks

Pick an expression or a constraint in the list, then **Add Track**. Each track drives it **From** one value **To** another, from **Start** for **Duration** seconds, with an easing. **Back and Forth** returns to the first value. With two tracks or more, **In Sequence** plays them one after another; **In Parallel** plays them together.

## Effects

Pick an **Effect** and an object, then **Add Effect**:

- Move: **Distance** and **Spin**, along a direction X, Y, Z.
- Translucency: **From** and **To**.
- Color: **From** and **To**.
- Along Path: Fixed or Follow Path. **Path from Selection** takes the selected edges as the path.
- Section: **From** and **To**, along a direction X, Y, Z, with no object.

Each effect has its own **Start** and **Duration**.

## Camera

**Add Key** keeps the current view at a time in seconds, with an easing.

## Timeline

Bars show the tracks and effects: drag one to move it, its end to stretch it. **Compute** computes the frames first; **Cancel** stops that. Then play, pause, step, or drag across the timeline. **Loop** plays again from the start; **Speed** goes from 0.25 x to 4 x. Failed frames are marked in red.

## Animation Movie

Render tab > Movie group. **Animation Movie** writes a WebM movie of a saved animation.
