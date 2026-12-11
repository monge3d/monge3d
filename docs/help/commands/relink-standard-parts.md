---
title: Relink Standard Parts
command: relink-standard-parts
related: [insert-fastener, reuse-library]
---

# Relink Standard Parts

Moves the copies of standard parts an assembly uses back to the standard parts folder, for example after moving an exported assembly.

File tab, desktop program. Shown only when the open assembly holds such copies.

![The File tab offering Relink Standard Parts](shots/exportassembly/relink-offered.png)

## What it does

1. Writes each copy to the standard parts folder.
2. Saves the assembly so it uses the parts there.
3. Removes the copies.

The status line gives the counts. Refused if the standard parts folder is on another drive than the work folder.
