---
title: Extrude
command: extrude
related: [revolve, hole, sketch]
---

# Extrude

Sweeps a section along a direction to make a solid, or a sheet if the section is open.

Home tab > Feature group.

![Extrude dialog with a handle on the section](shots/handles/extrude-handle.png)

## Section

**Select Curve**: a sketch, some of its curves, regions, or curves in space. **Sketch Section** draws a new sketch and brings you back to the dialog.

## Direction

Leave **Specify Vector** empty to use the inferred direction. **Reverse Direction** flips it.

## Limits

Set a type for **Start** and **End**:

| Type | Stops |
|---|---|
| Value | At a **Distance** from the section. Defaults: Start 0, End 25. |
| Symmetric Value | At the same distance on both sides. Sets both limits. |
| Until Next | On the next face of the body. |
| Until Selected | On faces, a plane or a body you pick. |
| Until Extended | On the plane of a planar face you pick. |
| Through All | Through the whole body. |

Start and End cannot be equal. Through All needs a Boolean other than None. You can also drag the handle in the graphics window.

With Until Selected and Until Extended, **Distance** (0 by default) shifts the limit along the direction. The section must still land on the face or body.

## Boolean

**Boolean**: Inferred, None, Unite, Subtract or Intersect. **Select Body** picks the target. A sheet, or a part with no solid, takes None.

## Draft

**From Start Limit** tapers the sides by an **Angle** (2° by default). It needs a Value start limit.

## Offset

Offsets the section before the sweep:

- **Single-Sided**: one **End** offset.
- **Two-Sided**: a **Start** and an **End** offset.
- **Symmetric**: one positive **End** offset on both sides.

Not available for curves in space.

## Settings

**Body Type**: Solid or Sheet. An open section always gives a sheet.

## Preview

**Preview** shows the result. **Show Result** applies it without closing the dialog.
