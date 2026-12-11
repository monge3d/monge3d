---
title: Results
command: [results, deformation, undeformed, show-mesh, max-min, iso-lines, flux-vectors, section, animate, update-contour-range, export-animation, identify, return-to-model]
related: [solve, new-study]
---

# Results

Shows a solved field on the deformed mesh, with a legend. Values in mm and MPa, or inches and psi.

Simulation application, Results tab.

![Banded contours on the deformed shape](shots/simulation/deformed-banded.png)

## Post View

- **Results** shows the contour. **Set Result** picks the field: nodal Displacement (magnitude, X, Y, Z) and Stress (Von Mises, Max, Mid and Min Principal); Temperature and Heat Flux for a thermal study; Temperature and Thermal Strain added for a thermal-structural one; Contact Pressure and Contact Status with contact. A modal study shows Displacement only.
- **Contour**: Smooth or Banded (ten bands).

## Mode

Modal studies. **Mode** picks the mode shape shown; **Previous Mode** and **Next Mode** step through them.

## Deformation

**Deformation** draws the mesh deformed. **Scale Type**: % of Model (largest displacement as a percent of the model size, 5 by default) or Absolute (a factor, 1 by default). Thermal studies have no Deformation group. **Scale** is the value.

## Display

- **Undeformed**: outline of the original part. Needs Deformation.
- **Show Mesh**: element edges.
- **Max/Min**: marks the largest and smallest values.
- **Iso Lines**: lines of equal value.

## Vectors

Thermal studies. **Flux Vectors** draws heat flux arrows; **Density** sets how many.

## Section

**Section** cuts the result by YZ Plane, XZ Plane or XY Plane, moved by **Offset** (0 to 100 %), or User Defined: a **Face**, **Point**, **Plane** or **Edge**, with a **Vector**. **Reverse** shows the other side.

## Animation

**Animate** plays from no deformation to full scale and back. The legend spans the whole cycle.

**Update Contour Range** fits the legend to each frame, when animating and in Export Animation.

**Export Animation** (Export group) writes a WebM movie: **Format**, **Frames per Second**, **Scale Type**, **Deformation Scale** and **Size**.

## Tools

**Identify** reads the value at the node nearest the cursor.

## Context

**Return to Model** goes back to the part with its constraints and loads.

## Tips

- The legend reads "Out of date: solve again" when the study changed since it was solved.
