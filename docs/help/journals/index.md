---
title: Journals
commands: [journal-editor, record, stop-recording]
related: [api, features, examples, python]
---

# Journals

A journal is a JavaScript or Python program that builds or changes a model through the same commands as the dialogs.

Tools tab > Journal group.

![The Journal Editor after a recording](shots/journal/recorded.png)

- [Journal API reference](api.md): every method a journal can call, generated from the program itself.
- [Feature types for journals](features.md): every feature `part.addFeature` makes, and its parameters.
- [Journal examples](examples.md): ten journals in both languages, ready to copy.
- [Python journals](python.md): what differs from JavaScript.

## Record a journal

1. Press **Record**.
2. Work as usual. Each command you finish (OK or Apply, Finish Sketch, an expression changed) adds one line. Mouse moves and previews are not recorded.
3. Press **Stop Recording**. The Journal Editor opens, in the language of its **Language** list.

Picked faces and edges are written by persistent names: the journal replays on the part as it was when recording began.

## Edit and run

**Edit** opens the Journal Editor. It completes methods after `part.`, feature types inside `addFeature("`, and parameter keys. Ctrl+Space completes anywhere.

**Run** plays the journal on the displayed part. One Undo takes back the whole run, even a failed or stopped one. **Stop** ends a run. A run is limited to 10 seconds of the journal's own time (engine time not counted) and 10 000 calls.

Prints and errors go to the Output pane, with the line, for example `Journal failed at line 3: the parameters is an object`.

The **Console** under it runs one statement at a time, each its own Undo step, and prints the value. Declared names are kept. Up and Down recall earlier statements.

## Step through a journal

- **Step Into**: to the next statement, into called functions (on the website, a function that is not async runs whole).
- **Step Over**: the next statement at the same depth.
- **Step Out**: back to the caller.
- **Run to Line**: to the line of the caret.
- **Continue**: to the next breakpoint or the end.

Click a line number to set or clear a breakpoint; Run stops there. While paused, the Variables pane shows what the statement sees.

## Save, open and reuse

**Save** writes the journal as **Name** with `.js` or `.py`: in the work folder on the desktop, as a download in a browser. **Open** lists the journals of the work folder (in a browser, picks a file).

To make a journal a button of the ribbon, the shortcut bar or the right-click menu: Tools tab > Journal group > **Customize**. A journal that starts with a dialog declaration opens that dialog from its button and gets the values as `params`:

```js
export const dialog = {
  title: "Plate",
  fields: [
    { name: "width", label: "Width", type: "length", default: 100 },
    { name: "holes", label: "Holes", type: "number", default: 4 },
  ],
};
await part.addFeature("block", { dx: params.width, dy: 60, dz: 8 });
```

Field types: `number`, `length`, `angle`, `select` (with `options`), `selection`, `vector`. Run in the editor uses the defaults.

## Several parts

A journal acts on the current part, the one displayed when it started.

- `part.newPart(name)`: a new part in its own tab, made current.
- `part.usePart(doc)`: back to the starting part, a part the journal made, the displayed assembly, or a component's part (the `doc` of `part.components()`).
- `part.addComponent(doc)`: places one of them as a component of the current part.
- `part.setWorkPart(component)`: makes a component the work part, as Make Work Part does; `part.setWorkPart()` returns to the assembly. See [the assembly example](examples.md#an-assembly-of-two-parts).

## Sketches from shapes

`part.addProfileSketch({ plane, shapes })` draws a fully constrained and dimensioned sketch from shapes. A shape is a `rectangle` (`width`, `height`, `center` or `corner`), a `circle` (`diameter`, `center`), `circles` of one `diameter` at a list of points, a `slot` (`length` between end centres, `width`, `center`, `angle`), a `polygon` through `points`, or `points` for holes. Sizes and coordinates may be formulas of the part's expressions:

```js
await part.addExpression("L", "80", "length");
const plate = await part.addProfileSketch({
  plane: { type: "datum", name: "XY" },
  shapes: [
    { type: "rectangle", width: "L", height: 50 },
    { type: "circles", diameter: 8, at: [["-L/2 + 10", 0], ["L/2 - 10", 0]] },
  ],
});
await part.addFeature("extrude", { sketch: plate, end: 6 });
```

The result is an ordinary sketch you can edit.

Curves are numbered so faces and edges can be named in advance: shape n (from 1) has curves 100n + 1, 100n + 2, ... in this order: rectangle bottom, right, top, left; polygon side from point k to the next; slot bottom line, right arc, top line, left arc; circles in order. The side face swept by curve 103 is `extrude:<feature>:side:103`. Shapes of one sketch must not cross or touch: put overlapping shapes in separate sketches and extrude with `boolean: "unite"`.

## Batch runs

Run a journal without a window on part files:

`Monge3D --batch <journal.js|journal.py> [--params name=value ...] [--save] [--report <file>] <part files...>`

A part is written back with `--save` or when the journal calls `part.save()`. The report gives `ok` or `failed` per file, then the printed output. A batch run exports no file, and parts made with `newPart` close with the run.

## What a journal cannot do

A journal reaches no file, network or window: only `part`, `print` and `console`. Exported files come to you as File > Export gives them. Drawings, simulation studies and interactive sketch steps have no methods yet: make them in the window, then let the journal export or solve them.
