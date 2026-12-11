---
title: Edit Reusable Component
command: edit-reusable-component
related: [reuse-library, insert-fastener, add-component]
---

# Edit Reusable Component

Changes the standard, size or length of a part from the [Reuse Library](reuse-library.md), such as an M6 screw that must become an M8.

Component menu, on a component that shows a library member.

![Edit Reusable Component on a screw](shots/fastenerlibrary/edit-reusable.png)

## How to

1. Open the menu of a screw placed with Insert Fastener and choose Edit Reusable Component.
2. Choose another Size and Length.
3. Press OK.

## Parameters

- **Standard**: the standards of the part's category.
- **Size**: the sizes of that standard.
- **Length**: the lengths for that size. Absent for a nut or a washer.

Changing the standard or size keeps the nearest size and length in the table.

## Result

OK replaces the component by the new member. It keeps its place and constraints. The status line counts constraints that found no face on the new part.

Identical components stay unchanged unless you check **Replace All Occurrences in Assembly** in Settings. There is no preview.

## On patterns and mirrors

On a pattern instance or a mirror copy that reuses its original's part, OK replaces the original, its instances and its mirror copies together. The entry is absent on a mirror copy with its own part.
