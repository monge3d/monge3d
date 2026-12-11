---
title: Tab, Flange and Contour Flange
command: [tab, flange, contour-flange, sheet-metal, sheet-metal-preferences]
related: [bend, closed-corner, flat-pattern]
---

# Tab, Flange and Contour Flange

Build a sheet metal part: a plate of one thickness, bent along its edges.

Sheet Metal tab, after **Application > Sheet Metal**.

![The Flange dialog on the edge of a base tab](shots/sheetmetal/sheetmetal-flange-dialog.png)

## How to

1. Choose **Application > Sheet Metal**.
2. Sketch a rectangle and choose **Tab**, then OK: a 1 mm plate.
3. Choose **Flange**, pick a top edge, then OK.

## Sheet Metal Preferences

File tab. **Global Parameters**: **Material Thickness**, **Bend Radius**, **Relief Depth**, **Relief Width** and **Neutral Factor**. New parts: thickness 1 mm, bend radius 1 mm, neutral factor 0.33. Changing a value rebuilds every feature that uses it.

In a dialog, such values read "(Sheet Metal Preferences)". Check **Use Local Value** to override one for that feature.

## Tab

Makes a flat plate from a closed sketch.

- **Type**: **Base** (the first plate, always) or **Secondary** (added onto a face).
- **Section**: the closed sketch.
- **Thickness**: Base only. **Reverse Direction** flips the side.

## Flange

Bends a wall up from a straight edge.

- **Edge**: pick it on the side to bend toward.
- **Width**: **Width Option** **Full**, **At Center**, **At End**, **From End** or **From Both Ends**. **Other End** measures from the other end.
- **Flange Properties**: **Length** (25 mm), **Angle** (90 degrees), **Length Reference** (Inside, Outside or Web), **Inset** (Material Inside, Material Outside or Bend Outside), **Offset**, **Reverse Offset**.
- **Bend Parameters**: Bend Radius and Neutral Factor.
- **Bend Relief**: **Relief** Square, Round or None, with Depth, Width and **Extend Relief**.

## Contour Flange

Sweeps an open sketch profile into bent sheet, such as a channel or bracket.

- **Type**: Base, or Secondary on an edge.
- **Section**: the open sketch.
- **Edge**: Secondary only. Leave empty to find it from the profile.
- **Thickness**: Base only, with Reverse Direction.
- **Width**: Base only. **Width Option** Finite or Symmetric, **Width** (50 mm), **Reverse Width**. Secondary runs To End.
- **Bend Parameters**, and **Bend Relief** for Secondary, as in Flange.
