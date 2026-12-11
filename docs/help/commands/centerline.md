---
title: Centerline
command: [centerline, center-mark, 2d-centerline, 3d-centerline, bolt-circle-centerline, circular-centerline, symmetrical-centerline, automatic-centerline]
related: [base-view, quick-dimension, hole-table]
---

# Centerline

Draws axis marks of holes, cylinders and symmetric parts on drawing views.

In a drawing: Home tab > Annotation group, in the Centerline list.

![The 3D Centerline dialog](shots/drawingcenterlines/menu-dialog.png)

## How to

1. Choose Centerline, then Center Mark.
2. Click a hole in a view. The mark is placed.
3. To mark a whole view at once, select it and choose Automatic Centerline.

## Kinds

| Kind | Pick |
|---|---|
| Center Mark | A circle or arc of a view. |
| 2D Centerline | Two parallel lines. |
| 3D Centerline | The side outline of a cylindrical or conical face. |
| Bolt Circle Centerline | Three to 32 holes, counterclockwise, then Create. |
| Circular Centerline | Three to 32 holes, counterclockwise, then Create. |
| Symmetrical Centerline | A start and an end point: an end, or a circle or arc centre. |

All picks of one mark must be in the same view. A centre picked twice is removed.

## Settings

**Extension**: how far the mark runs, 3 when empty. **Full Circle** (Bolt Circle and Circular Centerline): off gives an arc.

## Automatic Centerline

Last entry of the list. Select a view on the sheet first; it draws all the marks for that view.
