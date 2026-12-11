---
title: Part Families
command: [part-families, part-family-update, family-report]
related: [add-component, new-component, reuse-library]
---

# Part Families

Makes many parts from one template, such as bolts of each length. Columns are expressions or features; rows are members.

Tools tab > Utilities group.

![The Part Families table of a block](shots/partfamilies/table.png)

## How to

1. In a part, give a dimension a name, such as len.
2. Open Part Families, add len as a column and add rows B10, B20 and B30 with len 10, 20 and 30.
3. Press Create Parts.

## Spreadsheet Columns

Pick in **Available Columns** (expressions, or features when the type is Features) and press **Add Column**. **Chosen Columns** lists them; **Remove** takes one back.

In a feature column, **Yes** keeps the feature, **No** suppresses it, empty follows the template.

## Settings

**Family Save Folder**: where members are written. Beside the template if empty.

## Members

One row per member: **Member Name**, **Description**, and a value per column. Edit with **Add Row**, **Copy Row**, **Delete Row** and **Paste Rows** (rows pasted from a spreadsheet: expressions first, then features).

- **Verify Part**: builds the chosen rows and reports failures.
- **Create Parts**: writes the members. **Update Parts** rewrites them.
- **Save Family**: saves the table in the template.

## In an assembly

[Add Component](add-component.md) on a template opens **Choose Family Member**: narrow with **Family Attributes**, pick in **Matching Members**.

- **Family Report** (Assemblies tab > Component group > More): members in the assembly and those out of date.
- **Part Family Update**: rebuilds stale members and swaps those whose criteria now pick another, keeping constraints.
