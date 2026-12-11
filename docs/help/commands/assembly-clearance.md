---
title: Assembly Clearance
command: [assembly-clearance, simple-interference]
related: [assembly-constraints, move-component, measure]
---

# Assembly Clearance

Finds component pairs that interfere, touch, contain one another, or come closer than a safety distance.

Assemblies tab > Clearance Analysis group, or Analysis tab > Interference group.

![A pin within the clearance zone](shots/assemblymeasure/clearance-soft.png)

## How to

1. Choose Assembly Clearance.
2. Set the zone, for example 0.5.
3. Press Apply and read the browser.

## Clearance Set

Pick a saved analysis in **Clearance Set**, or start one with **New Set**.

## Objects to Analyze

**Collection**: All Objects or Selected Objects. With Selected Objects, pick them in **Select Components**.

## Safety Zones

**Default Clearance Zone**: the distance below which two components are too close. Default 0.

## Exceptions

Pairs you ignore or allow, each with a Remove button.

## Clearance Browser

After Apply, one row per pair with its type (Interference, Containment, Touching, Clearance Below or Clear) and a value. Click a row to select it.

- **Ignore** leaves the pair out of later analyses.
- **Allow Touching**, on a touching pair, accepts it.
- **Create Interference Body** makes the common solid of the selected row, or of every row, a body of the assembly.

## Simple Interference

Analysis tab > Interference group, or Assemblies tab > Clearance Analysis group. **First Body** and **Second Body** each take a component with all its bodies. **Interference Check Results** says whether they interfere.

## Tips

- A large assembly may not be fully checked in the time allowed. The dialog says how many pairs were not reached.
