---
title: Unite, Subtract, Intersect
command: [unite, subtract, intersect]
related: [extrude, shell]
---

# Unite, Subtract, Intersect

Combine solid bodies.

- **Unite** adds the tools to the target.
- **Subtract** removes the tools from the target.
- **Intersect** keeps what target and tools share.

Home tab > Feature group.

![The Unite dialog](shots/primitives/unite-dialog.png)

## How to

1. Make two overlapping blocks.
2. Choose Subtract, pick the first block as target and the second as tool.
3. Press OK. The second block leaves a pocket in the first.

## Target

**Select Body**: the body that keeps its name.

## Tool

**Select Body**: the tool bodies. Not the target.

## Settings

- **Keep Target**: also keeps a copy of the original target.
- **Keep Tool**: keeps the tool bodies.

## Preview

**Preview** shows the result. **Show Result** applies it without closing the dialog.

## Tips

- Extrude and Revolve have a Boolean group that does this in one step.
