---
title: Relax, Mechanism Mode and Animate Dimension
command: [relax-dimensions, relax-relations, mechanism-mode, alternate-solution, animate-dimension]
related: [auto-constrain, quick-dimension, geometric-constraints, ignore-relation]
---

# Relax, Mechanism Mode and Animate Dimension

Drag a sketch apart, move it as a linkage, or play a dimension between two values.

![A dimension that gives way while a curve is dragged](shots/sketchrelax/relax-dimensions-dragging.png)

## Relax Relations

Solve group toggle, off by default. Dragging releases the relations of what you drag. A persistent relation broken by the drag is deleted and named in the status line; Undo restores it. Fixed, Constant Length, Constant Angle and copies never relax.

Click a relation symbol to relax just that one; click again to hold it.

## Relax Dimensions

Solve group toggle, off by default. Dimensions give way while you drag, drawn magenta. At the end they take the measured value.

## Mechanism Mode

Solve group toggle. When turned on, **Yes** stores the relations inferred from the sketch now, **No** stores none. Drag a crank and the linkage follows with its lengths kept.

## Alternate Solution

Constraints group. Flips the selected dimension or relation, or the last one made, to its other solution.

## Animate Dimension

Constraints group. Drives a dimension between two values without changing the sketch.

- **Dimension**: the selected one by default.
- **Limits**: **Lower Limit**, **Upper Limit** and **Steps/Cycle**.
- **Display**: **Display Dimensions** while playing.

**OK** or **Apply** plays. **Stop** ends it and restores the sketch.
