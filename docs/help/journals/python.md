---
title: Python journals
related: [index, api, examples]
---

# Python journals

Choose **Python** in the **Language** list of the Journal Editor. A Python journal has the same `part` and methods, sandbox, limits and Undo as a JavaScript one. The [examples](examples.md) are in both languages.

![The Journal Editor after a recording](shots/journal/recorded.png)

## Calling the API

Every method is a coroutine: `await` it, at top level or in an `async def`. Arguments are positional: `part.exportStl("fine.stl", {"tolerance": 0.01})`, not `tolerance=0.01`.

Arguments and answers cross as JSON: dictionaries with string keys, lists (a tuple becomes a list), `True`, `False`, `None`. Write `body["volume"]`, not `body.volume`. NaN and infinity are refused at their line.

```python
body = await part.measureBody()
print(f"{body['volume']:.1f} mm3, centroid {body['centroid']}")
```

## Printing and errors

`print` writes to the Output pane. A failure shows the line and `Type: message`, for example `ZeroDivisionError: division by zero`; an API refusal shows its message alone.

## Packages

The standard library and `numpy` are there (loading numpy the first time is not counted in the journal's time). Any other import fails.

```python
import numpy as np

angles = np.linspace(0, 2 * np.pi, 6, endpoint=False)
await part.addFeature("cylinder", {"diameter": 80, "height": 10})
for a in angles:
    x, y = 30 * np.cos(a), 30 * np.sin(a)
    await part.addFeature("cylinder", {"point": [float(x), float(y), -1], "diameter": 8, "height": 12, "boolean": "subtract"})
```

Convert numpy numbers with `float()` or `int()` before passing them.

## Dialogs

Declare a dictionary `dialog` at the top, shaped as in JavaScript; the values arrive in the dictionary `params`:

```python
dialog = {"title": "Plate", "fields": [{"name": "width", "label": "Width", "type": "length", "default": 100}]}
await part.addFeature("block", {"dx": params["width"], "dy": 60, "dz": 8})
```

## Stepping and the console

Stepping and breakpoints work as in JavaScript (on the website, a `def` that is not `async` and a `lambda` run whole). The console keeps one interpreter: names live until the language changes or the editor closes. It prints the `repr` of the last expression.
