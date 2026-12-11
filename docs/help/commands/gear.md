---
title: Gear
command: gear
related: [circle, polygon, quick-dimension]
---

# Gear

Draws a spur gear, internal gear or rack as one closed loop, ready to extrude. The profile follows ISO 21771 with the ISO 53 profile A basic rack.

Sketch ribbon > Curve group.

![The Gear dialog](shots/sketchgear/gear-dialog.png)

## How to

1. Choose Gear, click the center point.
2. Set Module 2 and Number of Teeth 20, press OK.
3. Finish the sketch and extrude the profile.

## Type

**Type**: External, Internal or Rack. Rack is not offered with Mesh With.

At least 3 teeth for an external gear, 6 for an internal gear.

## Center Point

**Center Point**: click in the sketch or pick a point. **Rotation**: the direction of the middle of the first tooth, or of the pitch line of a rack.

## Mesh With

Optional. Pick a gear in the sketch. The new gear takes its module and pressure angle and is placed in mesh at the working distance, in the direction of **Angle**. **Module**, **Pressure Angle** and **Rotation** are then hidden. It is placed once: later changes to the first gear do not move it.

## Teeth

- **Module** (mm), or **Diametral Pitch** (1/in) in an inch part.
- **Number of Teeth**.
- **Pressure Angle**: 20, 14.5 or 25 degrees.
- **Profile Shift**. Not for a rack.
- **Backlash**: thins each tooth at the reference circle.

## Tooth Proportions

**Addendum**, **Dedendum** and **Root Fillet**, as factors of the module. Defaults: 1, 1.25 and 0.38. A root fillet too large for the rack tip is refused.

## Bore

External gear. **Bore Diameter**: a round hole, 0 (default) for none. Must be smaller than the root diameter.

## Rim

Internal gear. **Rim Diameter**: the outer circle. 0 (default) gives the root diameter plus twice the tooth depth. Must be larger than the root diameter.

## Editing

Double-click a curve of the gear to edit its values. The reference diameter dimension changes the module. Deleting any curve deletes the gear. Its curves take no dimensions of their own.
