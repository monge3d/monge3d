---
title: Delete Body
command: [delete-body]
related: [delete, trim-body, edit-parameters]
---

# Delete Body

Delete Body is a feature that takes bodies out of the part from its place in the history on. Use it to discard helper bodies, such as a tool kept for a later cut or a sheet used to trim, while keeping the features that made them.

Home tab > Feature group > **More** > Trim.

## How to

1. Choose More, then Delete Body.
2. Pick the bodies in the graphics window, or their features in the Part Navigator.
3. Check the preview, which shows the part without them, then OK.

## Body

**Select Body**: the bodies to delete, one or several.

## In the history

- The node reads Delete Body (n). Edit Parameters reopens it on its bodies.
- **Suppress** it and the bodies come back; Unsuppress takes them away again.
- A later feature that uses a deleted body fails and names what it lacks. A feature placed before Delete Body still sees the body.
- [Delete](delete.md) does not remove a body made by features: it removes features.
