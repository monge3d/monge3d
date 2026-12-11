---
title: Closed Corner and Break Corner
command: [closed-corner, break-corner]
related: [tab, bend, flat-pattern]
---

# Closed Corner and Break Corner

**Closed Corner** closes the gap where two flanges meet and cuts a relief. **Break Corner** rounds or bevels corners of the sheet outline.

Sheet Metal tab > Corner group.

![Closed Corner on two flanges](shots/sheetmetal-corner/sheetmetal-corner-dialog.png)

## Closed Corner

- **Type**: **Close and Relief** extends the flanges and cuts the relief; **Relief** cuts the relief only.
- **Bends to Close**: a curved face of each of the two bends.
- **Corner Properties**: **Treatment** Open (Close and Relief only), Circular Cutout, U Cutout or V Cutout. With Close and Relief, **Overlap** None, Side 1 or Side 2 with an **Overlap Ratio**, and **Gap** between the flanges (0.1 mm by default).
- **Relief Properties**: Circular Cutout takes a **Diameter** (4 mm by default); U Cutout a Diameter and a **Length**; V Cutout **Angle 1** and **Angle 2** (45° by default), an **Offset** and a Length (2 mm by default).

## Break Corner

- **Corner**: edges across the sheet thickness, at outline corners. Shift+click deselects.
- **Break Corner Properties**: **Method** **Blend** with a **Radius**, or **Chamfer** with a **Distance**, both 5 mm by default.
