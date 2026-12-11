---
title: Python journals
related: [index, api, examples]
---

# Journaux Python

Choisissez **Python** dans la liste **Langue** de l'Éditeur de journal. Un journal Python a le même `part` et les mêmes méthodes, le même bac à sable, les mêmes limites et la même annulation qu'un journal JavaScript. Les [exemples](examples.md) existent dans les deux langages.

![L'Éditeur de journal après un enregistrement](shots/journal/recorded.png)

## Appeler l'API

Chaque méthode est une coroutine : appelez-la avec `await`, au niveau principal ou dans un `async def`. Les arguments sont positionnels : `part.exportStl("fine.stl", {"tolerance": 0.01})`, et non `tolerance=0.01`.

Les arguments et les réponses transitent en JSON : dictionnaires à clés de type chaîne, listes (un tuple devient une liste), `True`, `False`, `None`. Écrivez `body["volume"]`, et non `body.volume`. NaN et l'infini sont refusés à leur ligne.

```python
body = await part.measureBody()
print(f"{body['volume']:.1f} mm3, centroid {body['centroid']}")
```

## Affichages et erreurs

`print` écrit dans le volet Sortie. Un échec affiche la ligne et `Type: message`, par exemple `ZeroDivisionError: division by zero` ; un refus de l'API affiche seulement son message.

## Paquets

La bibliothèque standard et `numpy` sont disponibles (le premier chargement de numpy n'est pas compté dans le temps du journal). Tout autre import échoue.

```python
import numpy as np

angles = np.linspace(0, 2 * np.pi, 6, endpoint=False)
await part.addFeature("cylinder", {"diameter": 80, "height": 10})
for a in angles:
    x, y = 30 * np.cos(a), 30 * np.sin(a)
    await part.addFeature("cylinder", {"point": [float(x), float(y), -1], "diameter": 8, "height": 12, "boolean": "subtract"})
```

Convertissez les nombres numpy avec `float()` ou `int()` avant de les transmettre.

## Boîtes de dialogue

Déclarez un dictionnaire `dialog` en tête, de même forme qu'en JavaScript ; les valeurs arrivent dans le dictionnaire `params` :

```python
dialog = {"title": "Plate", "fields": [{"name": "width", "label": "Width", "type": "length", "default": 100}]}
await part.addFeature("block", {"dx": params["width"], "dy": 60, "dz": 8})
```

## Pas à pas et console

Le pas à pas et les points d'arrêt fonctionnent comme en JavaScript (sur le site web, un `def` qui n'est pas `async` et une `lambda` s'exécutent entièrement). La console garde un seul interpréteur : les noms vivent jusqu'au changement de langage ou à la fermeture de l'éditeur. Elle affiche le `repr` de la dernière expression.
