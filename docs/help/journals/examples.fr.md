---
title: Journal examples
related: [index, api, features, python]
---

# Exemples de journaux

Chaque exemple existe en JavaScript et en Python. Ouvrez une nouvelle pièce, collez-en un dans l'Éditeur de journal (onglet Outils > groupe Journal > **Modifier**), choisissez son langage et cliquez sur **Exécuter**.

![L'Éditeur de journal après un enregistrement](shots/journal/recorded.png)

## Plaque paramétrique percée

Dimensions, épaisseur et trous sont des expressions : modifiez `w` ou `hole` dans Expressions et la plaque suit, les trous restant à `margin` des coins.

```js
await part.addExpression("w", "120", "length");
await part.addExpression("d", "80", "length");
await part.addExpression("t", "10", "length");
await part.addExpression("margin", "15", "length");
await part.addExpression("hole", "8", "length");
await part.addFeature("block", { dx: "w", dy: "d", dz: "t" });
const corners = [["margin", "margin"], ["w - margin", "margin"], ["w - margin", "d - margin"], ["margin", "d - margin"]];
for (const [x, y] of corners) {
  await part.addFeature("cylinder", { point: [x, y, -1], diameter: "hole", height: "t + 2", boolean: "subtract" });
}
const plate = await part.measureBody();
print(`plate: ${plate.volume.toFixed(1)} mm3`);
```

```python
await part.addExpression("w", "120", "length")
await part.addExpression("d", "80", "length")
await part.addExpression("t", "10", "length")
await part.addExpression("margin", "15", "length")
await part.addExpression("hole", "8", "length")
await part.addFeature("block", {"dx": "w", "dy": "d", "dz": "t"})
corners = [("margin", "margin"), ("w - margin", "margin"), ("w - margin", "d - margin"), ("margin", "d - margin")]
for x, y in corners:
    await part.addFeature("cylinder", {"point": [x, y, -1], "diameter": "hole", "height": "t + 2", "boolean": "subtract"})
plate = await part.measureBody()
print(f"plate: {plate['volume']:.1f} mm3")
```

## Trous pilotés par une table

Positions et diamètres des trous lus dans une table, telle que collée depuis un tableur.

```js
const holes = [
  { x: 15, y: 15, d: 6 },
  { x: 50, y: 15, d: 10 },
  { x: 85, y: 15, d: 6 },
  { x: 30, y: 45, d: 8 },
  { x: 70, y: 45, d: 8 },
];
await part.addFeature("block", { dx: 100, dy: 60, dz: 8 });
for (const hole of holes) {
  await part.addFeature("cylinder", { point: [hole.x, hole.y, -1], diameter: hole.d, height: 10, boolean: "subtract" });
}
const walls = await part.findFaces({ surface: ["cylinder"] });
print(`${holes.length} holes, ${walls.names.length} cylindrical faces`);
```

```python
holes = [
    {"x": 15, "y": 15, "d": 6},
    {"x": 50, "y": 15, "d": 10},
    {"x": 85, "y": 15, "d": 6},
    {"x": 30, "y": 45, "d": 8},
    {"x": 70, "y": 45, "d": 8},
]
await part.addFeature("block", {"dx": 100, "dy": 60, "dz": 8})
for hole in holes:
    await part.addFeature("cylinder", {"point": [hole["x"], hole["y"], -1], "diameter": hole["d"], "height": 10, "boolean": "subtract"})
walls = await part.findFaces({"surface": ["cylinder"]})
print(f"{len(holes)} holes, {len(walls['names'])} cylindrical faces")
```

## Exporter dans tous les formats

La pièce en STEP, IGES et STL. Sans nom de fichier, le fichier prend le nom de la pièce.

```js
await part.addFeature("block", { dx: 40, dy: 30, dz: 20 });
await part.exportStep();
await part.exportStep("block-ap242.step", { schema: "ap242" });
await part.exportIges();
await part.exportStl("block-fine.stl", { tolerance: 0.01 });
print("4 files exported");
```

```python
await part.addFeature("block", {"dx": 40, "dy": 30, "dz": 20})
await part.exportStep()
await part.exportStep("block-ap242.step", {"schema": "ap242"})
await part.exportIges()
await part.exportStl("block-fine.stl", {"tolerance": 0.01})
print("4 files exported")
```

## Rapport de mesure

Volume, aire et centre de gravité de chaque corps.

```js
await part.addFeature("block", { dx: 50, dy: 40, dz: 10 });
await part.addFeature("cylinder", { point: [100, 20, 0], diameter: 30, height: 40 });
const { bodies } = await part.names();
for (const body of bodies) {
  const m = await part.measureBody(body.name);
  const [x, y, z] = m.centroid.map((value) => value.toFixed(2));
  print(`${body.name}: volume ${m.volume.toFixed(1)} mm3, area ${m.area.toFixed(1)} mm2, centroid (${x}, ${y}, ${z})`);
}
```

```python
await part.addFeature("block", {"dx": 50, "dy": 40, "dz": 10})
await part.addFeature("cylinder", {"point": [100, 20, 0], "diameter": 30, "height": 40})
names = await part.names()
for body in names["bodies"]:
    m = await part.measureBody(body["name"])
    x, y, z = (f"{value:.2f}" for value in m["centroid"])
    print(f"{body['name']}: volume {m['volume']:.1f} mm3, area {m['area']:.1f} mm2, centroid ({x}, {y}, {z})")
```

## Une famille de pièces

Une entretoise en trois tailles à partir d'une table, chacune mesurée et exportée dans son propre fichier STEP.

```js
await part.addExpression("od", "20", "length");
await part.addExpression("bore", "8", "length");
await part.addExpression("h", "10", "length");
await part.addFeature("cylinder", { diameter: "od", height: "h" });
await part.addFeature("cylinder", { point: [0, 0, -1], diameter: "bore", height: "h + 2", boolean: "subtract" });
const sizes = [
  { name: "S", od: 12, bore: 5, h: 6 },
  { name: "M", od: 20, bore: 8, h: 10 },
  { name: "L", od: 30, bore: 12, h: 16 },
];
for (const size of sizes) {
  await part.setExpression("od", String(size.od));
  await part.setExpression("bore", String(size.bore));
  await part.setExpression("h", String(size.h));
  const { volume } = await part.measureBody();
  await part.exportStep(`spacer-${size.name}.step`);
  print(`spacer ${size.name}: ${volume.toFixed(1)} mm3`);
}
```

```python
await part.addExpression("od", "20", "length")
await part.addExpression("bore", "8", "length")
await part.addExpression("h", "10", "length")
await part.addFeature("cylinder", {"diameter": "od", "height": "h"})
await part.addFeature("cylinder", {"point": [0, 0, -1], "diameter": "bore", "height": "h + 2", "boolean": "subtract"})
sizes = [
    {"name": "S", "od": 12, "bore": 5, "h": 6},
    {"name": "M", "od": 20, "bore": 8, "h": 10},
    {"name": "L", "od": 30, "bore": 12, "h": 16},
]
for size in sizes:
    await part.setExpression("od", str(size["od"]))
    await part.setExpression("bore", str(size["bore"]))
    await part.setExpression("h", str(size["h"]))
    body = await part.measureBody()
    await part.exportStep(f"spacer-{size['name']}.step")
    print(f"spacer {size['name']}: {body['volume']:.1f} mm3")
```

## Arrondir les arêtes d'une face

Arêtes désignées par leur nom persistant : les quatre arêtes de la face supérieure d'un bloc, dont le nom se termine par `zmax`.

```js
const block = await part.addFeature("block", { dx: 60, dy: 40, dz: 20 });
const { edges } = await part.names();
const top = edges.filter((name) => name.includes(`box:${block}:zmax`));
await part.addFeature("edgeBlend", { edges: top, radius: 4 });
const { volume } = await part.measureBody();
print(`${top.length} edges rounded, volume ${volume.toFixed(1)} mm3`);
```

```python
block = await part.addFeature("block", {"dx": 60, "dy": 40, "dz": 20})
names = await part.names()
top = [name for name in names["edges"] if f"box:{block}:zmax" in name]
await part.addFeature("edgeBlend", {"edges": top, "radius": 4})
body = await part.measureBody()
print(f"{len(top)} edges rounded, volume {body['volume']:.1f} mm3")
```

## Ce que retire chaque fonction

Désactivez chaque trou tour à tour, mesurez la pièce, réactivez le trou.

```js
await part.addFeature("block", { dx: 80, dy: 40, dz: 10 });
await part.addFeature("cylinder", { point: [20, 20, -1], diameter: 10, height: 12, boolean: "subtract" });
await part.addFeature("cylinder", { point: [60, 20, -1], diameter: 16, height: 12, boolean: "subtract" });
const whole = (await part.measureBody()).volume;
for (const feature of await part.features()) {
  if (feature.type !== "cylinder") continue;
  await part.suppressFeature(feature.id);
  const without = (await part.measureBody()).volume;
  await part.suppressFeature(feature.id, false);
  print(`feature ${feature.id} removes ${(without - whole).toFixed(1)} mm3`);
}
```

```python
await part.addFeature("block", {"dx": 80, "dy": 40, "dz": 10})
await part.addFeature("cylinder", {"point": [20, 20, -1], "diameter": 10, "height": 12, "boolean": "subtract"})
await part.addFeature("cylinder", {"point": [60, 20, -1], "diameter": 16, "height": 12, "boolean": "subtract"})
whole = (await part.measureBody())["volume"]
for feature in await part.features():
    if feature["type"] != "cylinder":
        continue
    await part.suppressFeature(feature["id"])
    without = (await part.measureBody())["volume"]
    await part.suppressFeature(feature["id"], False)
    print(f"feature {feature['id']} removes {without - whole:.1f} mm3")
```

## Un assemblage de deux pièces

Deux pièces, puis un assemblage des deux : la base fixée, le dessus posé sur elle par une contrainte Contact.

```js
const base = await part.newPart("base");
await part.addFeature("block", { dx: 80, dy: 60, dz: 10 });
const top = await part.newPart("top");
await part.addFeature("block", { dx: 40, dy: 30, dz: 20 });
await part.newPart("stack");
const lower = await part.addComponent(base);
const upper = await part.addComponent(top, "top", { origin: [10, 10, 40] });
await part.addConstraint({ type: "fix", a: { occurrence: [lower] } });
const touch = await part.addConstraint({
  type: "touchAlign",
  orientation: "touch",
  a: { occurrence: [upper], ref: { type: "face", name: "box:1:zmin" } },
  b: { occurrence: [lower], ref: { type: "face", name: "box:1:zmax" } },
});
const names = (await part.components()).map((component) => component.name);
print(`components ${names.join(", ")}; constraint ${touch.status}`);
```

```python
base = await part.newPart("base")
await part.addFeature("block", {"dx": 80, "dy": 60, "dz": 10})
top = await part.newPart("top")
await part.addFeature("block", {"dx": 40, "dy": 30, "dz": 20})
await part.newPart("stack")
lower = await part.addComponent(base)
upper = await part.addComponent(top, "top", {"origin": [10, 10, 40]})
await part.addConstraint({"type": "fix", "a": {"occurrence": [lower]}})
touch = await part.addConstraint({
    "type": "touchAlign",
    "orientation": "touch",
    "a": {"occurrence": [upper], "ref": {"type": "face", "name": "box:1:zmin"}},
    "b": {"occurrence": [lower], "ref": {"type": "face", "name": "box:1:zmax"}},
})
names = [component["name"] for component in await part.components()]
print(f"components {', '.join(names)}; constraint {touch['status']}")
```

## Faces trouvées par type et par relation

`findFaces` trouve des faces par type, `relatedFaces` par relation. Ici, les deux cylindres d'un lamage se trouvent l'un l'autre comme coaxiaux.

```js
await part.addFeature("block", { dx: 40, dy: 40, dz: 20 });
await part.addFeature("cylinder", { point: [20, 20, -1], diameter: 8, height: 22, boolean: "subtract" });
await part.addFeature("cylinder", { point: [20, 20, 14], diameter: 14, height: 7, boolean: "subtract" });
const walls = await part.findFaces({ surface: ["cylinder"] });
const planes = await part.findFaces({ surface: ["plane"] });
const [related] = await part.relatedFaces([walls.names[0]], ["coaxial"]);
print(`${walls.names.length} cylindrical and ${planes.names.length} planar faces; ${related.names.length} coaxial to the first`);
```

```python
await part.addFeature("block", {"dx": 40, "dy": 40, "dz": 20})
await part.addFeature("cylinder", {"point": [20, 20, -1], "diameter": 8, "height": 22, "boolean": "subtract"})
await part.addFeature("cylinder", {"point": [20, 20, 14], "diameter": 14, "height": 7, "boolean": "subtract"})
walls = await part.findFaces({"surface": ["cylinder"]})
planes = await part.findFaces({"surface": ["plane"]})
related = (await part.relatedFaces([walls["names"][0]], ["coaxial"]))[0]
print(f"{len(walls['names'])} cylindrical and {len(planes['names'])} planar faces; {len(related['names'])} coaxial to the first")
```

## Un rapport de l'historique

Les fonctions avec leur état, et les expressions avec leurs valeurs.

```js
await part.addExpression("size", "25", "length");
const cube = await part.addFeature("block", { dx: "size", dy: "size", dz: "size" });
await part.renameFeature(cube, "cube");
await part.addFeature("sphere", { center: [0, 0, 0], diameter: "size", boolean: "subtract" });
for (const feature of await part.features()) {
  print(`${feature.id} ${feature.type} ${feature.name || "-"}${feature.suppressed ? " (suppressed)" : ""}${feature.error ? ` failed: ${feature.error}` : ""}`);
}
for (const expression of await part.expressions()) print(`${expression.name} = ${expression.formula} (${expression.value.toFixed(3)})`);
```

```python
await part.addExpression("size", "25", "length")
cube = await part.addFeature("block", {"dx": "size", "dy": "size", "dz": "size"})
await part.renameFeature(cube, "cube")
await part.addFeature("sphere", {"center": [0, 0, 0], "diameter": "size", "boolean": "subtract"})
for feature in await part.features():
    state = " (suppressed)" if feature["suppressed"] else ""
    failed = f" failed: {feature['error']}" if feature["error"] else ""
    print(f"{feature['id']} {feature['type']} {feature['name'] or '-'}{state}{failed}")
for expression in await part.expressions():
    print(f"{expression['name']} = {expression['formula']} ({expression['value']:.3f})")
```
