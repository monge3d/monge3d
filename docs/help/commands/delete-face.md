---
title: Delete Face
command: delete-face
related: [move-face, resize-blend]
---

# Delete Face

Removes faces from a solid and extends the faces around to close the gap. Takes away holes, blends, bosses and pockets, on native or imported parts.

Home tab > Direct Modeling group. Needs a solid body.

![The Delete Face dialog with a face picked](shots/syncstep/delete-face.png)

## How to

1. Choose Delete Face.
2. Pick the wall of a hole.
3. Press OK. The hole is gone.

## Type

- **Face**: deletes the faces picked.
- **Hole**: deletes every round hole of the body whose diameter is at most **Hole Size <=** (10 mm by default). Pick any face of the body.

## Face

**Select Face** picks the faces. A face that cannot go alone takes the rest of its feature with it, such as the floor of a blind hole.

## Cap Face

**Select Face** (optional): a planar face or plane that closes the gap instead. The faces around are trimmed or extended to it. Use it where the faces around never meet, such as a flat face between tangent blends. If they do not close on the cap, the deletion is refused.

## Face Finder

**Find Clone** (off by default) adds faces like the ones picked, listed in **Found**. **Exact Match**: same kind, size and area. **Loose Match**: same radius.

## When it is refused

The message says why and the faces are highlighted:

- A planar face whose neighbours stand square to it, such as a face of a block: "the faces around it stand square to it, and extended they never meet to close the part".
- Extended faces that do not meet.
- With a cap: "the faces around it, trimmed or extended, do not close on the cap".
