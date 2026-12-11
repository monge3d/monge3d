---
title: Shape Analysis
command: [face-curvature, curve-curvature, reflection, draft-analysis, section-analysis, surface-continuity, deviation-gauge]
related: [shaded-with-edges, through-curves]
---

# Shape Analysis

Shows how smooth curves and faces are. Each analysis is kept in the Part Navigator, where its menu can **Edit** or **Delete** it.

Analysis tab > Shape Analysis group.

![Face Curvature shading a body](shots/curvature/shade.png)

## Curve Curvature

A comb of needles along curves or edges, longer where they bend more. **Curve**: the curves. **Comb**: **Reverse Direction**, **Show Max/Min**, **Show Inflections**. **Analysis** lists the maximum, minimum and inflections.

## Face Curvature

Colours faces by curvature. **Result Type**: Gaussian, Mean, Minimum, Maximum or Radius. **Legend**: **Fix Data Range** keeps the range when the model changes.

## Reflection

Reflected stripes that show breaks of tangency or curvature. **Image**: Black Lines, Black and White Lines or Colored Lines. **Line Direction**: Horizontal or Vertical. **Line Thickness**.

## Draft Analysis

Colours faces by draft against a **Draw Direction** (**Specify Vector**), between **Limits** in degrees. **Couple Limits** keeps them equal. **Reverse All** flips the faces of the **Target**.

## Section Analysis

Combs along sections of the faces by **Parallel Planes**. **Analysis Display**: **Show Comb**, **Peak**, **Inflection**. **Settings**: **Needle Direction** Inside or Outside. **Analysis** lists each section's maximum and minimum.

## Surface Continuity

Relation group. Checks how faces meet: pick edges, or faces to check every edge two of them share.

- **Continuity Checking**: **G0 (Position)**, gap in mm; **G1 (Tangent)**, angle between normals in degrees; **G2 (Curvature)**, curvature jump, by **Curvature Check** Sectional, Gaussian, Mean or Absolute.
- **Analysis Display**: **Needle Scale**, **Needles** per edge, **Show Label** (a dot at each maximum), **Tolerance Markup** (green within the **Tolerances**, red beyond), **Show Out of Tolerance Only**.
- **Analysis** lists the maximum of each check per edge.

## Deviation Gauge

Relation group. Colours faces by their distance to a reference.

- **Select Object**: faces or bodies to check.
- **Select Reference Object**: faces, edges, curves or a datum plane. Against faces or a plane the distance is signed.
- **Colors**: Blend (green at zero, red to the largest positive, blue to the largest negative) or Stepped by the **Inner** and **Outer** tolerances. **Absolute Value** drops the sign.
- **Analysis** gives maximum, minimum, mean, and the points inside each tolerance.
