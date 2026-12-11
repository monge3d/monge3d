---
title: Global Shaping
command: [global-shaping]
related: [swept, offset-surface]
---

# Global Shaping

Carries a whole body from a base curve onto a control curve: bends a bar onto an arc, offsets it onto an S curve, stretches, compresses or twists it.

Surface tab > Edit Surface group.

Each point keeps its place along the base curve and its distance from it. Faces, edges and names are kept, so later features still find them. Every face becomes a freeform surface.

- **Type**: **By Curve**.
- **Sheet to Deform**: the body. Leave empty when the part has one.
- **Base Curve**: the curve the body lies along, usually its axis. One chain.
- **Control Curve**: the curve it is carried onto.
- **Location**: **% Arc Length** on the control curve where the base starts, from 0 (its start) to less than 100.
- **Twist Angle Definition**: degrees along the base. **Law Type**: **Constant** (0 by default), **Linear** or **Cubic** from a **Start** to an **End**, **By Equation** or **By Law Curve**.
- **Keep Base Length**: on (default), the body keeps its length. Off, it stretches over the rest of the control curve.
- **Keep Input Sheet**: makes a new body and keeps the input.
- **Body Type**: **As Input**, **Solid** (must close) or **Sheet**.
- **Distance Tolerance**: 0.01 mm by default.

A curve that bends tighter than the body is wide is refused.

## What it is for

Showing a part in a deformed state: envelope, interference, pictures. It computes no mechanics. Holes and cylinders of the result are no longer recognized as such.

## Preview

**Preview** shows the result. **Show Result** applies it without closing the dialog.
