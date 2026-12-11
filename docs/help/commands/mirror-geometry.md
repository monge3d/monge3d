---
title: Mirror Geometry, Pattern Geometry
command: [mirror-geometry, pattern-geometry]
related: [mirror-feature, pattern-feature, move-object]
---

# Mirror Geometry, Pattern Geometry

Mirror Geometry copies a whole body through a plane. Pattern Geometry repeats a whole body. Each copy is a separate body that follows the source. To copy features instead, use [Mirror Feature](mirror-feature.md) or [Pattern Feature](pattern-feature.md).

Home tab > Feature group > **More**.

![A plate with its holes, copied as a whole body by Pattern Geometry](shots/patterns/pattern-geometry.png)

## How to

1. Choose More, then Mirror Geometry.
2. Pick the body.
3. Pick the plane to mirror through, then OK.

## Geometry to Mirror

**Select Object**: the body.

## Mirror Plane

**Specify Plane**: a planar face or datum plane, or build one.

## Geometry to Pattern

**Select Object**: the body.

## Pattern Definition

**Layout**: Linear, Circular, General or Along, with the fields of [Pattern Feature](pattern-feature.md):

- **Linear**: Direction 1, and Direction 2 with Use Direction 2, each with spacing and Symmetric.
- **Circular**: Rotation Axis and Angular Direction.
- **General**: a From point and To points.
- **Along**: a Path, its Path Method and spacing.

## Preview

**Preview** shows the result. **Show Result** applies it without closing the dialog.
