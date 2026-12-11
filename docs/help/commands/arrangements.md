---
title: Arrangements and Display Sets
command: [arrangements, individually-positioned, used-arrangement, display-sets]
related: [show-exact, move-component, assembly-constraints]
---

# Arrangements and Display Sets

An **arrangement** is one set of component positions in an assembly, such as a mechanism open and closed. A **display set** is the part of a component's geometry it shows.

Assemblies tab > Arrangements group.

![The Arrangements dialog](shots/arrangements/arrangements-dialog.png)

## Arrangements

Double-click an arrangement, or select it and press **Use**, to make it active. **New** adds an arrangement, **Copy** copies the selected one. **Rename** edits its name in place. **Delete** removes it, except the active one and the last one. **Set as Default** makes it open with the assembly. The list in the ribbon group also switches the active one.

A component moves in one arrangement only once it is **Individually Positioned** (right-click it). **Used Arrangement**, in a subassembly's menu, chooses which of its arrangements this assembly uses.

## Display Sets

**Work Part Display Set** lists the sets. **Model** holds the bodies and components, **Entire Part** everything, **Empty** nothing; the last two cannot be edited. **Add New** adds a set, **Set as Current** makes the selected one current, **Remove** deletes it.

- **Settings**: **Display Set Name**. In an assembly, **Automatically Add Components** puts new components in the set.
- **Objects of** the set: select bodies, then **Add Selected** or **Remove Selected**.

A component shows a set through [Replace Display Set](show-exact.md#replace-display-set) in its menu, or the Display Set column of the Assembly Navigator.
