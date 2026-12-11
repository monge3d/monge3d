---
title: Edit Section and Clip Section
command: [edit-section, clip-section]
related: [section-view, shaded-with-edges]
---

# Edit Section and Clip Section

Cut the display of the model by planes to see inside. The bodies do not change.

View tab > Visualization group. Needs a solid body.

![A section of the part](shots/sectiontools/section-start.png)

**Edit Section** (Ctrl+H) opens the View Section dialog. **Clip Section** turns the cut on and off and keeps its planes.

## Type

One Plane, Two Parallel Planes, or Box.

## Section Plane

- **Orientation**: Absolute, WCS or Screen.
- **X**, **Y**, **Z** set the plane normal to that axis. **Alternate Plane** goes to the next one.
- **Specify Plane** takes a face, an edge or a circle; **Specify Origin** a point. **Reverse Direction** flips the side kept.

## Offset

**Offset** moves the plane, with a slider and a **Step**.

## Second Plane

Two Parallel Planes: **Thickness** between the planes.

## Box

**Thickness**, **Width** and **Height** of the box.

## Display Settings

**Show Manipulator** shows drag handles. **Orient View to Plane** turns the view square to the plane.

## Cap Settings

**Show Cap** fills the cut faces, in the **Cap** colour.

## Section Curve Settings

**Show Section Curves Preview** draws the cut outlines, in the **Curve** colour, 1 to 5 px **Width**.

## Sections

Type a **Name** and press **Save Section** (**Replace Section** if the name exists). Click a saved section to apply it again.
