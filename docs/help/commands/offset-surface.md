---
title: Offset Surface, Variable Offset, Variable Offset Face, Thicken and Offset Face
command: [offset-surface, variable-offset, variable-offset-face, thicken, offset-face]
related: [shell, sew, through-curve-mesh]
---

# Offset Surface, Variable Offset, Variable Offset Face, Thicken and Offset Face

Move faces along their normals.

Surface tab > Base group. **Thicken** and **Offset Face** are also in Home tab > Feature group > More.

![The Offset Surface dialog](shots/surfaceedit/offset-surface-dialog.png)

## Offset Surface

Copies faces as new sheet bodies, one per set of touching faces.

- **Face** and its **Offset 1**: 5 mm by default, not 0. Negative, or **Reverse Direction**, goes the other way. All faces on one body.
- **Add New Set**: other faces with their own offset, shown in the **List**.
- **Feature Output**: **One Feature for All Faces** or **One Feature for Each Face**.
- **Partial Result** > **Enable Partial Offset**: keeps the faces that work. The others are selected and the status line says why. Off, one failing face refuses the whole.

## Variable Offset

Copies one face as a sheet, at a distance that varies over it.

- **Faces to Offset**: the face.
- **Offset A** to **Offset D**: the distances at four points. 5 mm by default; some may be 0, not all. **Apply to All** sets one **Offset** for all four.
- **Points** > **U** and **V**: each point's place on the face, 0 to 1. Defaults are the corners. No three points on one line.
- **Settings** > **Method**: **Cubic** (default) or **Linear**.

## Variable Offset Face

Splits a face into regions by curves and offsets each region, or bridges it, to raise or sink a panel.

- **Type**: **Panel**.
- **Face**: the face. **Reverse Direction** flips every offset.
- **Region Boundary**: curves running edge to edge or closed, projected on the face.
- **Offset**: for regions not listed, 0 by default.
- **Select Region**: click inside a region. **Role**: **Offset** with its own value, or **Bridge**. **Add New Set** adds a region to the **List**.
- **Continuity**: **Connected (G0)** or **Tangent (G1)**. A bridge touches at least two regions, none a bridge.
- **Body Output**: **Offset as New Body**, or **Offset Original Body** (regions on shared edges must stay at 0).

## Thicken

Gives a sheet a thickness to make a solid.

- **Select Sheet Body**: the sheet.
- **Offset 1** (2 mm by default) and **Offset 2** (0 by default), along the normal. They must differ. **Reverse Direction** flips the normal.
- **Region to Pierce**: faces left without thickness. A sheet pierced across falls into separate bodies.
- **Region of Different Thickness**: faces with their own **Region Offset 1** (1 mm by default), **Region Offset 2** (0 by default) and **Reverse Direction**. **Add New Set** adds a region to the **List**. A face belongs to one region at most.
- Where regions meet flush, their thicknesses must overlap, or they are refused.
- **Boolean**: None (a new body, default), Unite, Subtract or Intersect. Without a solid body, None only.

## Offset Face

Moves faces of a solid along their normal.

- **Faces to Offset** and **Offset**: 1 mm by default, not 0.
- **Add New Set**: other faces with another offset, in the **List**.
- **Reverse Direction**: into the body.

## Preview

**Preview** shows the result. **Show Result** applies it without closing the dialog.
