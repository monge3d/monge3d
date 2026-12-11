---
title: Sew, Unsew and Patch
command: [sew, unsew, patch]
related: [trim-sheet, bounded-plane, offset-surface]
---

# Sew, Unsew and Patch

Join sheets, take bodies apart, or replace part of a body by a sheet.

Surface tab > Combine group. Sew is also in the Home tab More menu.

![The Sew dialog](shots/surfacecombine/sew-dialog.png)

## Sew

Joins sheets along shared edges into one sheet, or a solid when they close.

- **Type**: Sheet.
- **Target**: **Select Sheet Body**.
- **Tool**: **Select Sheet Body**. Not the target.
- **Settings**: **Keep Target**, **Keep Tool**, **Optimize Faces**, **Check Tangency**, **Tolerance** (0.000001 mm by default).

## Unsew

Splits a sheet or solid into separate sheet bodies.

- **Type**: **Edge** (along **Edges to Unsew**) or **Face** (around **Faces to Unsew**).

## Patch

Replaces the region of a body inside the open edges of a sheet by that sheet. The open edges must lie on the body and close a loop.

- **Target**: **Select Body**, solid or sheet.
- **Tool**: **Select Sheet Body**. Not the target.
- **Target Region to Remove**: **Reverse Direction** picks the other side.
- **Settings**: **Tolerance**, 0.01 mm by default.

A solid stays a solid when the faces close.
