---
title: Hole
command: hole
related: [extrude, edge-blend, chamfer, sketch]
---

# Hole

Drills simple, counterbored, countersunk, tapered, clearance or threaded holes at points.

Home tab > Feature group. Needs a solid body.

![Hole dialog](shots/dialogs/hole-direction-refused.png)

## Type

- **General Hole**: you give the diameter and form.
- **Screw Clearance Hole**: ISO, sized from a screw and a fit.
- **Threaded Hole**: ISO metric thread.

## Position

**Specify Point**: a sketch, sketch points, point features or vertices. **Sketch Section** draws new points. The count of holes shows under the list.

## Direction

**Hole Direction**:

- Normal to Sketch, into the Body
- Normal to Face
- Along Vector, with Reverse Direction
- Along Sketch Normal
- Against Sketch Normal

Sketch directions need all points in one sketch. A direction that drills nothing is refused and OK stays disabled.

## Form and Dimensions

General Hole, **Form**:

| Form | Fields |
|---|---|
| Simple | Diameter |
| Counterbored | C-Bore Diameter (greater than Diameter) and C-Bore Depth |
| Countersunk | C-Sink Diameter (greater than Diameter) and C-Sink Angle |
| Tapered | Diameter and Taper Angle |

Screw Clearance Hole:

- **Form**: Simple, Counterbored (socket head cap screw) or Countersunk.
- **Screw Type** (countersunk): **Countersunk Head, 7721** (ISO 2009 and ISO 7046 heads, ISO 15065 countersink, up to M10) or **Socket Countersunk Head, 10642** (90 degree, head flush).
- **Screw Size**: sizes of that type only. Larger sizes need a General Hole.
- **Fit**: Close (H12), Normal (H13) or Loose (H14).

Threaded Hole: **Size**, **Thread Depth** (Full, 1.0 to 3.0 times the diameter, or Custom with **Depth of Thread**) and **Rotation** (Right Hand or Left Hand).

**Depth Limit**: Value, Until Selected, Until Next or Through Body (default).

- Value: **Depth**, plus **Depth To** (Cylinder Bottom or Cone Tip) and **Tip Angle** (118 degrees by default), except for Tapered.
- Until Selected: **Select Object** picks the stopping face or plane.

## Chamfer

**Start Chamfer** and **End Chamfer**, each with **Offset** (0.6 mm) and **Angle** (45 degrees). A Threaded Hole takes a **Diameter** instead of **Offset**, the thread size by default.

- Start Chamfer: not for Countersunk or Tapered forms.
- End Chamfer: Through Body only, not for Tapered.

## Boolean

**Boolean**: None or Subtract (default). **Select Body** picks the target.

## Settings

**Extend Start**.

## Preview

**Preview** shows the result. **Show Result** applies it without closing the dialog.
