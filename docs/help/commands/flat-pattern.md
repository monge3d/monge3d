---
title: Flat Pattern and Flat Solid
command: [flat-pattern, flat-solid, export-flat-pattern]
related: [tab, bend, base-view]
---

# Flat Pattern and Flat Solid

**Flat Solid** unbends a sheet metal part into a separate body. **Flat Pattern** draws the blank as curves: outline, bend centerlines and bend tangent lines. **Export Flat Pattern** writes them to a DXF file.

Sheet Metal tab > Flat Pattern group.

Bend lengths come from the bend radius, thickness and neutral factor in [Sheet Metal Preferences](tab.md#sheet-metal-preferences).

![The flat pattern of a tab and a flange](shots/sheetmetal-flat/sheetmetal-flat-pattern.png)

## Stationary Face or Upward Face

Stationary Face for Flat Solid, Upward Face for Flat Pattern. **Select Face**: a flat face that keeps its place. None uses the top of the base tab.

## Orientation

**Orientation Method**: **Default**, or **Edge** to lay a straight edge along X, picked with **Select Edge**.

## Settings

**Fix at Current Timestamp**: later features do not change the result.

## Preview

**Preview** shows the result. **Show Result** applies it without closing the dialog.

## Export Flat Pattern

- **Output File** > **File Name**: the DXF file, the part name followed by `_flat` by default.
- **Flat Pattern**: the last flat pattern of the part is written. Make one with Flat Pattern first.
- **Flat Pattern Geometry Types**: the outline is always written. Bend-up Centerlines, Bend-down Centerlines, Bend Tangent Lines and Interior Cutout Curves are checked by default.

## Tips

- On a drawing, [Base View](base-view.md) offers the flat patterns in Model View to Use.
