---
title: Expressions
command: [expressions]
related: [quick-dimension, animation]
---

# Expressions

Named values or formulas, such as `length = 40` or `width = length / 2`. Dimensions and feature values that use them follow their changes.

Tools tab > Utilities group.

![The Expressions dialog](shots/history/expressions.png)

## Visibility

**Show**: all, named, used in formulas or unused expressions. **Filter** keeps the expressions whose name or formula contains the text.

## The list

Columns: **Name**, **Formula**, **Source**, **Value**, **Units**, **Type**, **Status** (Out of date, Measured, Not measured). Click a name or formula to edit it in place. The row tooltip says what uses it. The button at the end of the row deletes it.

## New Expression

Choose the **Type** (Number, Point or Vector) and, for a number, the **Dimensionality** (Length, Angle or Constant). Type a **Name** and a **Formula**, then press Enter or **Create**. **Create Interpart Expression** takes an expression from another loaded part. Formulas can use other expressions, numbers and functions, in any value field of any dialog.

## Tips

- A sketch dimension is an expression too: rename it to use it elsewhere.
