---
title: Recover Session
command: recover-session
related: [sketch, extrude]
---

# Recover Session

Opens unsaved work from the previous session in a tab of its own.

File tab > **Recover Session**, offered when the status line reads "Unsaved work of the previous session".

![A part recovered after a new start](shots/autosave/recovered.png)

## When it is offered

- After a new start, if the last session had changes never saved to a file.
- Not after a page reload: a reload brings back the open parts.
- Not once you have recovered.

## What it does

Opens the part in a new tab, marked as changed, under its old name. An untouched empty part is closed. Save the part to keep it.

## Tips

- Recover before changing anything: your first change replaces the saved copy.
- Only the last session is kept.
