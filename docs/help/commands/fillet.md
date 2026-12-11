---
title: Fillet
command: fillet
related: [sketch-chamfer, quick-trim, edge-blend]
---

# Fillet

Rounds the corner between two sketch curves with a tangent arc. For solid edges, see [Edge Blend](edge-blend.md).

Sketch ribbon > Edit Curve group. Key `F`.

![A fillet between a line and an arc](shots/sketchfillet/line-arc-preview.png)

Click a corner, or pick the two curves one after the other. Type the radius or move the cursor and click.

## How to

1. Draw two lines that meet at a corner.
2. Choose Fillet and click the corner.
3. Type a radius and press Enter.

## Fillet Method

- **Trim**: cuts the curves back to the fillet.
- **Untrim**: keeps the curves and adds the arc.

## Options

- **Delete Third Curve**: pick a third curve; the fillet is tangent to all three and the third is removed.
- **Create Alternate Fillet**: uses the other arc that fits.
