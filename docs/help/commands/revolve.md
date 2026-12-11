---
title: Revolve
command: revolve
related: [extrude, hole, sketch]
---

# Revolve

Turns a section about an axis. The section may touch the axis but not cross it.

Home tab > Feature group.

![Revolve dialog with a handle on the angle](shots/handles/revolve-handle.png)

## Section

**Select Curve**: a sketch, some of its curves, regions, or curves in space. An open section makes a sheet.

## Axis

**Specify Vector**: a line, edge, datum axis, two points, or a WCS axis. **Reverse Direction** flips it. **Specify Point** places the axis when it is not inferred.

## Limits

**Start** and **End**: **Value** (an angle) or **Until Selected** (a face or plane). Defaults: 0 and 360 degrees.

- End minus Start must be over 0 and at most 360.
- Only one limit can be Until Selected.

You can also drag the handle.

![A section revolved about a line](shots/curvesection/revolve-about-line.png)

## Boolean

**Boolean**: Inferred, None, Unite, Subtract or Intersect. **Select Body** picks the target. A sheet, or a part with no solid, takes None.

## Settings

**Body Type**: Solid or Sheet. An open section always gives a sheet.

## Preview

**Preview** shows the result. **Show Result** applies it without closing the dialog.
