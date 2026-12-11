---
title: Bend, Jog, Unbend, Rebend and Hem Flange
command: [bend, jog, unbend, rebend, hem-flange]
related: [tab, flat-pattern, closed-corner]
---

# Bend, Jog, Unbend, Rebend and Hem Flange

Fold a sheet metal part, or unfold it for a while.

Sheet Metal tab > Bend group, with the Sheet Metal application on.

![The Bend dialog on a sketch line](shots/sheetmetal-bend/sheetmetal-bend-dialog.png)

## Bend

Folds the sheet along a sketch line on a flat face.

- **Bend Line**: the sketch line.
- **Target**: the flat face, or none for the face the line lies on.
- **Bend Properties**: **Angle** (90 degrees by default, less than 180), **Reverse Direction**, **Reverse Side** (which side moves), **Inset** (Outer Mold Line Profile, Bend Center Line Profile, Inner Mold Line Profile, Material Inside or Material Outside), **Extend Section** (carries the line to the face edges).
- **Bend Parameters** and **Bend Relief**: as in [Flange](tab.md#flange).

## Jog

Two close bends along a sketch line: a step or a Z.

- **Jog Line** and **Target**: as in Bend.
- **Jog Properties**: **Height** (10 mm by default), **Reverse Direction**, **Reverse Side**, **Angle**, **Height Reference** (Outside or Inside), **Inset** (Material Inside, Material Outside or Bend Outside), **Extend Section**.

## Unbend and Rebend

Unbend flattens bends so you can cut across them. Rebend folds them again with the cuts.

- Unbend: **Stationary Face**, a flat face that stays put (none keeps each bend's own side). **Bend**: a curved face of each bend.
- Rebend: **Unbend** names the Unbend to fold again, Last Unbend by default.

## Hem Flange

Folds an edge back onto the sheet.

- **Type**: Open.
- **Edge to Hem**: a straight edge, on the side the hem folds toward.
- **Inset**: Material Inside, Material Outside or Bend Outside.
- **Bend Parameters**: Bend Radius, **Flange Length** (10 mm by default), Neutral Factor.
