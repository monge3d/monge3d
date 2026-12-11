---
title: Work Part and Displayed Part
command: [make-work-part, make-displayed-part, display-parent, find-components, select-assembly]
related: [add-component, new-component, geometry-linker]
---

# Work Part and Displayed Part

The **displayed part** is the assembly in the window. The **work part** is the component you edit in place. New features go into the work part; the other components stay drawn, dimmed.

![A component made the work part inside its assembly](shots/workpart/assembly-work-part.png)

## How to

1. In an assembly, double-click a component in the Assembly Navigator.
2. Sketch and extrude: the feature goes into that component.
3. Right-click the assembly at the top of the Assembly Navigator and choose Make Work Part.

## Make Work Part

Double-click a component, right-click it and choose **Make Work Part**, or use the button in Assemblies tab > Context Control group. To come back, do the same on the assembly at the top of the Assembly Navigator. A suppressed or unloaded component cannot be the work part.

## Make Displayed Part and Display Parent

**Make Displayed Part** opens the component alone. **Display Parent** (Assemblies tab > Context Control group) goes back to the assembly; its menu can go up several levels.

## Find Components

Context Control group. Selects components by name or attribute.

## Select Assembly

Right-click a component of a subassembly and choose **Select Assembly** to select the subassembly.
