---
title: Insert Fastener
command: insert-fastener
related: [reuse-library, edit-reusable-component, add-component, assembly-constraints]
---

# Insert Fastener

Places a screw, washer and nut in a hole of an assembly and constrains them.

Assemblies tab > Component group, or the [Reuse Library](reuse-library.md). Needs an assembly with components.

Select the cylindrical wall of a hole, then choose the command. The screw length is set from the material along the hole axis (the stack).

![Insert Fastener in a countersunk hole](shots/fastenerlibrary/fastener-countersunk-dialog.png)

## How to

1. Display an assembly with a part holding a hole and a part to be fastened to it.
2. Select the wall of the hole, then choose Insert Fastener.
3. Check the size and length, then press OK.

## Fastener

- **Screw**: a 90 degree countersink offers only countersunk screws (ISO 10642).
- **Size**: sizes not larger than the hole. The largest is proposed. A 6.6 mm or 6 mm hole both take M6.
- **Length**: for a through hole, the shortest standard length covering the stack, washer, nut and two pitches.

## Settings

- **Washer** and **Nut**: for a through hole.
- **Reverse Direction**: puts the screw on the other side. Not for a blind hole.

A countersunk screw sits in the countersink, with no washer. A blind or tapped hole takes the screw alone, sized from the thread.

## Result

Each part gets an Infer Center/Axis constraint to the hole and an Align constraint to its face. A message shows when no size fits.
