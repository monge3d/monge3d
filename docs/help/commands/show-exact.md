---
title: Load States and Suppression
command: [show-exact, show-lightweight, assembly-load-options, suppress-component, unsuppress-component, replace-display-set]
related: [arrangements, add-component, make-work-part]
---

# Load States and Suppression

Components load **Exact** (full geometry) or **Lightweight** (triangles only, still pickable by face, built in full when needed). Large assemblies open faster lightweight.

![The Assembly Load Options dialog](shots/loadoptions/load-options.png)

## Show Exact and Show Lightweight

Assemblies tab > Component group > More menu, or a component's right-click menu. The Assembly Navigator shows each load state.

## Assembly Load Options

File tab > **Assembly Load Options**. Works with no part open.

- **Part Versions** (installed program only): **Load** As Saved, From Folder, or From Search Folders.
- **Scope**: **Load** All Components or Structure Only (the tree without parts). **Load as**: Automatic, Fully Load, Partially Load or Minimally Load - Lightweight.
- **Load Behavior**: **Cancel Load on Failure** stops when a part is missing.
- **Saved Load Options**: **Save as Default**, **Restore Default**, **Save to File** and **Load from File**.

## Suppress Component and Unsuppress Component

Component group > More menu. A suppressed component is left out and not drawn, but stays in the Assembly Navigator.

## Replace Display Set

Component right-click menu: Model, Entire Part, Empty, or a set of the part. See [Arrangements and Display Sets](arrangements.md).
