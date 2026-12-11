---
title: Resize Blend, Resize Hole
command: [resize-blend, resize-hole]
related: [edge-blend, hole, delete-face]
---

# Resize Blend, Resize Hole

Change the radius of rounded faces, or the sizes and form of a hole. Works on imported bodies with no features.

Home tab > Direct Modeling group. Face, Face Finder and Size are for rounds; Hole Face, Form and Dimensions for holes.

![Resize Blend on a rounded edge](shots/synchronous/resize-blend.png)

## How to

1. Choose Resize Blend.
2. Pick a rounded face. Radius shows its radius.
3. Type the new radius, then OK.

## Face

**Select Face**: the rounded faces. **Radius** takes the value measured on the first face. Drag the handle to change it.

## Face Finder

**Find Clone** (off by default) adds similar rounds, listed in **Found**. **Exact Match**: same kind, size and area. **Loose Match**: same radius only.

## Size

**Radius**: 5 mm until a face is picked.

## Hole Face

**Select Face**: one face of the hole. Faces on the same axis, counterbore and countersink included, come with it.

## Form

**Form**: As Recognized, Simple, Counterbored or Countersunk.

## Dimensions

**Diameter**, **Depth**, **Counterbore Diameter**, **Counterbore Depth**, **Countersink Diameter** and **Countersink Angle**, as the form has them. Leave a size at 0 to keep it.
