---
title: Editing features
command: [edit-parameters, edit-with-rollback, make-sketch-internal, make-sketch-external, suppress, break-link, reorder-before, reorder-after, make-current-feature, select-whole-branch, feature-group]
related: [delete, extrude, sketch]
---

# Editing features

Right-click a feature in the Part Navigator, or a face it made, to change it. Entries that cannot apply are greyed.

![The menu of a feature in the Part Navigator](shots/dialogs/navigator-context-menu.png)

## Edit Parameters and Edit with Rollback

Both reopen the feature's dialog.

- **Edit with Rollback** (double-click): shows the part as it was before the feature, so you pick what it was built from.
- **Edit Parameters**: keeps the finished part on screen. A reference the feature cannot depend on is refused on OK.

**Edit Sketch** appears for a feature made from a sketch, such as Extrude or Hole.

## Make Sketch Internal and Make Sketch External

**Make Sketch Internal** files a sketch used by one feature only under that feature in the Part Navigator. **Make Sketch External** lists it again on its own row. A Hole keeps its points in an internal sketch.

## Suppress

**Suppress** leaves the feature and its dependents out without deleting them. **Unsuppress** puts them back, with the suppressed features they need. The check box of a row or a group does the same, in one undo step.

## Break Link

For a linked body: it stops following its source and keeps its shape. Undo, or checking Associative in its dialog, links it again.

## Reorder Before and Reorder After

Pick the feature to move before or after. Only moves that keep parents before children are listed. A move the part cannot rebuild is refused with the feature names.

## Make Current Feature

Rolls the part back to just after this feature. Later features are greyed and new ones go here. Make the last feature current to return to the end, or drag the rollback bar in the Part Navigator.

## Select Whole Branch

Selects the feature and every feature that depends on it, directly or not.

## Feature Group

Collects the selected features into a Part Navigator group, nested if they already share one. Right-click a group to Suppress, Hide, Make Current or Delete its features, or to Rename, Feature Group or Ungroup it. The group shows how many features it holds.

## The rest of the menu

Hide or Show, Copy, Move to Layer, Rename, Delete and Information are in [Objects](delete.md).
