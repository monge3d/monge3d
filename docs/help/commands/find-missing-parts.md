---
title: Find Missing Parts
command: [find-missing-parts, part-not-found]
related: [add-component, import-step, recover-session]
---

# Find Missing Parts

Reopens the Part Not Found dialog for an assembly with missing parts. The dialog also opens by itself when such an assembly is opened.

File tab, shown only while a part is missing.

![The Part Not Found dialog listing a missing plate](shots/partnotfound/plate-not-found.png)

A missing part is drawn as its box and marked not found in the Assembly Navigator. The list shows the file it was last saved at.

## Buttons

- **Find File…**: pick the file. It is matched by the part it holds, so a renamed file is found. Any other part is refused.
- **Add Search Folder…**: adds a search folder and looks for every missing part in it. Desktop only.
- **Close**: leaves the parts missing. The assembly stays usable.

The dialog closes once every part is found.
