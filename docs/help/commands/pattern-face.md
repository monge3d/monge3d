---
title: Pattern Face
command: pattern-face
related: [pattern-feature, mirror-geometry, move-face]
---

# Pattern Face

Copies a pocket, hole or boss, as its faces, to other places on the same body. Works on imported bodies.

Home tab > Direct Modeling group. Needs a solid body.

![The Pattern Face dialog](shots/synchronous/pattern-face-dialog.png)

## How to

1. Choose Pattern Face.
2. Pick every face of a hole: its wall and, for a blind hole, its floor.
3. Choose Linear, pick an edge for Direction 1, type a count of 4 and a pitch of 20, then OK.

## Face

**Select Face**: every face of the pocket, hole or boss. An incomplete set is refused.

## Pattern Definition

**Layout**: Linear, Circular, General or Along, as in [Pattern Feature](pattern-feature.md).

- **Linear**: Direction 1 with Spacing (Count 2, Pitch Distance 10 mm by default) and Symmetric. Direction 2 is off by default.
- **Circular**: Rotation Axis and Angular Direction.
- **General**: a From point and To points.
- **Along**: a Path, its Path Method and spacing.

A copy that does not fit on the body is refused with its number.

## Preview

**Preview** shows the result. **Show Result** applies it without closing the dialog.
