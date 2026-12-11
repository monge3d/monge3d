---
title: Trim Body, Split Body
command: [trim-body, split-body]
related: [extrude, unite, datum-plane]
---

# Trim Body, Split Body

Trim Body cuts a body and discards one side. Split Body cuts it into separate bodies.

Home tab > Feature group.

![Trim Body cutting a block by a plane](shots/primitives/trim-body-preview.png)

## How to

1. Choose Trim Body.
2. Pick the block.
3. Pick a datum plane that crosses it.
4. Check the preview, use Reverse Direction if the wrong half is kept, then OK.

## Target

**Select Body**: the body to cut.

## Tool

**Tool Option**:

- **Face or Plane**: a face, sheet body or datum plane. A solid face is extended if short; a sheet face stands for the whole sheet.
- **New Plane**: built in place.
- **Extrude** (Split Body): a section and direction, Normal of the Section by default.
- **Revolve** (Split Body): a section, an axis and a point.

Trim Body discards the side the tool normal points to. **Reverse Direction** keeps it instead.

The tool must cut through the body.
