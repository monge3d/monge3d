---
title: Geometry Linker and Assembly Features
command: [geometry-linker, interpart-link-browser, promote-body, assembly-cut]
related: [make-work-part, unite, add-component]
---

# Geometry Linker and Assembly Features

Geometry Linker copies geometry of a component into the work part and keeps it following its source. Promote Body and Assembly Cut change bodies in the assembly only, not in the parts.

Assemblies tab > General group.

![The Geometry Linker dialog](shots/geometrylinker/linker-dialog.png)

## Geometry Linker

Make the receiving part the work part first.

- **Type**: Body, Face, Composite Curve, Datum, Sketch or Point.
- Pick the object in the graphics window, the Assembly Navigator or the list.
- **Settings** > **Associative**: keeps the link. Unchecked, the copy is plain.
- **Fix at Current Timestamp**: keeps the copy as the source is now.
- **Make Position Independent**: ignores where the source component stands.

**Break Link** in a linked feature's menu keeps the geometry and stops following.

## Interpart Link Browser

**Links to Display**: All in Session or In Displayed Part. Each link shows **Part**, **Object**, **Source Part** and **Status**: Up to date, Out of date, Broken, Source not loaded, or Link broken by the user. **Update** refreshes a link; **Break Link** breaks it.

## Promote Body

More menu, with the assembly as work part. **Body**: bodies or components to copy into the assembly, so assembly features can change them.

## Assembly Cut

More menu, with the assembly as work part. **Target**: the bodies to cut. **Tool**: the bodies that cut. The targets are promoted; the parts do not change.

Assembly features are in the Assembly Features folder of the Assembly Navigator.
