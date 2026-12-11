---
title: Your first assembly
related: [add-component, assembly-constraints, measure]
---

# Your first assembly

Place two parts in an assembly and constrain them.

## 1. Make the parts

Make each part alone (File tab > **New**, **Block**, **Save As…**) and keep both open.

## 2. Create the assembly

File tab > **New**, choose the Assembly template and press **OK**. Open the Assemblies tab.

## 3. Add components

1. Press **Add Component** (Component group).
2. Click a part in the Loaded Parts list. With no point picked, it goes to the origin.
3. Press **OK**, and repeat for the second part. **Open…** loads a part that is not open yet.

![The first component, previewed before OK](shots/assembly/add-component-casing.png)

See [Add Component](../commands/add-component.md).

## 4. Constrain them

1. Press **Assembly Constraints** (Component Position group). The type is Touch Align.
2. Pick a face of each component and press **Apply**. The second one moves until the faces touch.

![Two faces picked for a Touch Align](shots/assemblyconstraints/touch-picked.png)

Then choose another type, such as **Concentric** on two circular edges, and press **Apply**. Press **OK** when done.

![After a Concentric constraint](shots/assemblyconstraints/concentric.png)

See [Assembly Constraints](../commands/assembly-constraints.md).

## 5. Check

[Measure](../commands/measure.md) (Analysis tab) reads the distance between two components.

## 6. Save

File tab > **Save All** saves the assembly and every changed part. **Save Parts…** lets you choose which to save.
