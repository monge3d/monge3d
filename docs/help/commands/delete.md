---
title: Delete, Rename, Copy, Cut, Paste, Information
command: [delete, rename, copy, cut, paste, information]
related: [edit-parameters, add-component]
---

# Delete, Rename, Copy, Cut, Paste, Information

Right-click menus of features, bodies and components, in the navigators and the graphics window. They act on what was right-clicked, with the rest of the selection when it applies.

![Delete names the features that depend on the one deleted](shots/dialogs/delete-names-the-dependents.png)

## Delete

**Delete** (Ctrl+D or Delete) removes features or components. If other features use them, a dialog lists them: **Delete All** removes them too. A body is not deleted on its own: delete the features that made it, or add a [Delete Body](delete-body.md) feature to keep them.

## Rename

**Rename** (F2 for a feature) edits the name in the navigator.

## Copy, Cut and Paste

- **Bodies**: Copy (Ctrl+C), then Paste (Ctrl+V) into the work part as bodies without parameters, in any part and any units. Cut is not offered for bodies.
- **Components**: Copy, Cut (Ctrl+X) and Paste between assemblies. A copy keeps the part, place, name, display overrides and constraints. A pattern or mirror instance is pasted as a free component.

## Information

**Information** (Ctrl+I) shows what is known of the object: a feature's type, status, parameters, parents and children; a body's feature, volume and area; a face or edge's feature and body. Also in Analysis tab > Information group, for the selection.

## Hide and Move to Layer

**Hide** (Ctrl+B) hides the object; on a hidden one it reads Show. **Move to Layer** puts it on another layer.
