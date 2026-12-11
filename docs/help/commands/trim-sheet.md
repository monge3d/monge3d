---
title: Trim Sheet and Untrim
command: [trim-sheet, untrim]
related: [extend-sheet, sew, project-curve]
---

# Trim Sheet and Untrim

Cut a sheet by boundaries, or give a face back its whole surface.

Surface tab > Combine group.

![The Trim Sheet dialog](shots/surfaceedit/trim-sheet-dialog.png)

## Trim Sheet

- **Target**: **Select Sheet Body**.
- **Boundary**: **Select Object** takes curves, faces and planes. Curves are projected onto the sheet.
- **Projection Direction**: **Normal to Face** (default), **Normal to Curve Plane** or **Along Vector**, which has **Reverse Direction**. Except with Normal to Face, **Project Both Sides** is offered, checked by default.
- **Region**: **Select Region**, a point on the sheet, then **Keep** (default) or **Discard** it.

Separate pieces become separate sheets.

## Untrim

Copies each face as a sheet on its whole surface: a plane gets the rectangle around the face, a cylinder or cone its full turn, a freeform face its whole surface.

- **Face**: the faces to untrim.
