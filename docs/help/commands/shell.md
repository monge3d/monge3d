---
title: Shell
command: shell
related: [extrude, edge-blend, draft]
---

# Shell

Hollows a solid to a wall thickness, open where you remove faces, or closed.

Home tab > Feature group.

![Shell previewed on a block](shots/detail/shell-preview.png)

## How to

1. Choose Shell.
2. Pick the top face of a block.
3. Type a thickness, for example 2.
4. Press OK. The block becomes an open box.

## Type

- **Remove Faces, Then Shell**: the picked faces are removed.
- **Shell All Faces**: leaves a closed cavity.

## Face to Pierce

**Select Face**: the faces to remove. Tangent neighbours come along, so a rounded rim goes whole.

## Body to Shell

**Select Body**: the body to hollow.

## Thickness

**Thickness** must be positive. **Reverse Direction** puts the wall outside, so the body grows.

## Alternate Thickness

Gives some faces another thickness.

- **Select Face**: the faces of the set.
- **Thickness 1, 2...**: the thickness of the set.
- **Add New Set** starts another set. The **List** shows each set to edit or remove.

A face cannot be in two sets.

## Preview

**Preview** shows the result. **Show Result** applies it without closing the dialog.

## Tips

- Round edges with [Edge Blend](edge-blend.md) before shelling to get a rounded cavity.
- Right-click a face and choose Shell to start with it picked.
