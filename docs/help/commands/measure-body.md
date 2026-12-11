---
title: Measure Body
command: measure-body
related: [measure, add-component]
---

# Measure Body

Gives the volume, area, mass, center of mass and moments of one or several bodies.

Analysis tab > Measure group, next to [Measure](measure.md).

![Measure Body on two bodies](shots/measuremethods/measure-body-two.png)

## Body

**Select Body**: the list shows the bodies taken.

- Click a body to add it. Click it again, or Shift+click, to remove it.
- Drag a rectangle to add the bodies inside it. Shift to remove.
- Click empty space to empty the list.
- Bodies of components count too. A body taken twice counts once.

## Material

Density comes from the material. With none, assign one in Tools tab > Assign Materials; until then a default density of 7830.64 kg/m³ is used and the results say so.

## Settings

- **Associative**: the values follow the model.
- **Fix at Current Timestamp**: with Associative, for bodies of the part only.
- **Display Annotation**.

## Results

- **Bodies**: how many are measured, for several bodies.
- **Volume**, **Surface Area** and **Mass**.
- **Material** and **Density**, for one body.
- **Centroid (Absolute)**, and **Centroid (WCS)** when the WCS has moved.
- Principal moments, principal axes and radii of gyration.

Several bodies are measured as one set, about its center of mass. A sheet body adds area only.

The button beside a number copies it. **Create Expression** makes an expression `p1`, `p2`, and so on. Lengths are in the units of the part (mm or in), masses in kg.

## Create Point at Center of Mass

Makes a point at the center of mass. With **Associative** on, for bodies of the part, it moves when the bodies or materials change. Otherwise it is a plain point.

## Tips

- Without Associative, nothing is saved in the part.
