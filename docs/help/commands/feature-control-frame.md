---
title: PMI Annotations
command: [feature-control-frame, datum-target, datum-feature-symbol, note, surface-finish-symbol]
related: [pmi, quick-dimension]
---

# PMI Annotations

Puts tolerances, datums, notes and surface finish symbols on the model: **Feature Control Frame**, **Datum Target**, **Datum Feature Symbol**, **Note** and **Surface Finish Symbol**.

PMI tab > Annotation group. Needs **Application > PMI** and a solid body.

![A feature control frame on a face](shots/pmiannotation/frame-on-face.png)

## Associated Objects

Pick the faces, or for a Note the object its leader points to. For a Datum Target, **Specify Point** places the target on the face. **Remove Leader** removes the leader of a Note.

**Feature of Size** (Datum Feature Symbol) and **Stack Under** (Feature Control Frame) attach the symbol to a PMI dimension instead of a leader.

## Origin

As for [PMI dimensions](pmi.md#origin): **Alternate Plane**, **Specify Plane** and **Lock Plane**. A Note can also stay **Parallel to Screen**. Not shown for a Datum Target or a symbol attached to a dimension.

## Feature Control Frame

- **Characteristic**: Straightness, Flatness, Circularity, Cylindricity, Parallelism, Perpendicularity, Angularity, Position, Concentricity / Coaxiality, Symmetry, Profile of a Line, Profile of a Surface, Circular Runout or Total Runout.
- **Zone Shape**: None, Diameter or Spherical Diameter.
- **Tolerance Value** and **Material Condition**: None, Maximum Material or Least Material.
- **Datum References**: Primary, Secondary and Tertiary, each a datum letter with its material modifier. Form tolerances (Straightness, Flatness, Circularity, Cylindricity) take none.
- **Modifiers**: **Offset Zone UZ**, **Common Zone (CZ)**, **Free State Ⓕ**, **Projected Zone Ⓟ** with its **Projected Length**, and **Between** two letters.
- **Rows**: **Frame** is Single (Stacked Rows) or Composite. **Add Row** adds up to three rows under the first.
- **Leader** > **All Around**: None, All Around or All Over.

## Datum Feature Symbol and Datum Target

**Letter** names the datum.

Datum Target, **Target** group:

- **Type**: Point (X), Line or Area.
- Area: **Area Shape** Circular or Rectangular, and **Hatched**.
- **Length** (Line), **Diameter** (circular area), **Width** and **Height** (rectangular area).
- **Datum Letter** and **Target Number**: targets are numbered under their letter.

## Note

Type the text in **Text Input**.

## Surface Finish Symbol

- **Attributes** > **Material Removal**: Open (Basic), Material Removal Required or Material Removal Prohibited.
- **Ra (µm)**, **Production Method**, **Lay Direction**, **All Around**.
- **Leader**: Plain, or None to stand the symbol on the face.
