---
title: Thread
command: thread
related: [hole, chamfer, extrude]
---

# Thread

Puts a screw thread on a cylindrical face, a shaft or a hole.

Home tab > Feature group.

![The Thread dialog](shots/thread/thread-dialog.png)

## How to

1. Choose Thread and click the cylinder of a shaft.
2. Leave the size From the Face and the length Full Thread.
3. Check Chamfer and press OK.

## Thread Type

**Thread Type**:

- **Symbolic** (default): a mark on the face, shown in drawings and callouts. Fast, shape unchanged.
- **Detailed**: cuts a real helical groove.

## Cylinder

**Select Cylinder**: the face to thread.

## Size

**Shaft Size**:

- **From the Face**: nearest metric size within 5 % of the diameter (the tap drill for a hole). A 9.8 mm shaft is M10.
- **From the Table**: **Size** lists metric sizes, coarse pitch first, then fine (M10 x 1.25).
- **Manual Input**: **Major Diameter** and **Pitch**.

## Length

- **Full Thread** (checked by default) threads the whole face. Unchecked, set **Length**.
- **Select Start**: an optional plane or face to start at. Without it, the thread starts at the face.
- **Reverse Direction** runs the thread the other way.

## Settings

- **Rotation**: Right Hand or Left Hand.
- **Method**: Cut, Rolled, Milled or Ground. Stored and reported only.
- **Chamfer**: 45 degrees at the start, to the minor diameter (shaft) or major diameter (hole). Refused when material stands past the start.
- **Include Instances** (Symbolic): also threads pattern and mirror copies of the face.

## Detailed threads

The groove has the ISO metric 60 degree profile and is always cut, never added. Past a free end the groove runs out; against a shoulder it stops short.

- It is slow: up to several seconds for an M10, at every update. After 30 seconds it is given up and the body is left unchanged.
- Refused with a message: forms other than metric or unified, angles other than 60, multiple starts, a pitch too coarse for the diameter.
- Detailed threads are not copied to pattern instances.

## Preview

**Preview** shows the result. **Show Result** applies it without closing the dialog.
