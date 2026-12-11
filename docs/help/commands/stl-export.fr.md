---
title: STL Export
command: [export-stl, stl, stl-export]
related: [add-component, measure]
---

# Export STL

Écrit les corps d'une pièce ou d'un assemblage sous forme de triangles, pour l'impression 3D ou un autre programme.

Onglet Fichier > menu Exporter.

![Les options de l'export STL](shots/stlimport/stl-export-options.png)

## Exporter vers

**Nom du fichier**.

## Objets à exporter

**Chaque corps volumique** d'une pièce, ou **Chaque composant** d'un assemblage, sauf si vous en sélectionnez. Les composants masqués sont exclus. Les composants n'exportent que leur ensemble de référence.

## Options

- **Type de fichier de sortie** : Binaire (par défaut) ou Texte.
- **Tolérance de corde** : écart maximal entre les triangles et la surface, supérieur à 0. Par défaut 0,08 mm (0,003 in). Plus petite, elle donne plus de triangles.
- **Tolérance angulaire** : angle maximal entre triangles voisins, supérieur à 0 et au plus 90 degrés. Par défaut 30.
- **Tolérance d'adjacence** : distance en deçà de laquelle les arêtes ouvertes sont soudées, 0 ou plus. Par défaut 0.
- **Unités** : Millimètres, Pouces ou Mètres.
- **Écrire les normales des facettes** : cochée par défaut.

Pièce à plusieurs corps : **Un fichier par corps**.

Assemblage :

- **Sortie** : **Un fichier**, ou **Un fichier par composant**, nommé `<name>-<component>.stl` (les répétitions numérotées `-2`, `-3`). Les corps de l'assemblage lui-même vont dans `<name>.stl`.
- **Coordonnées** (Un fichier par composant) : **Assemblage** (placés comme assemblés, les fichiers se rechargent ensemble) ou **Pièce** (comme dans chaque pièce, pour l'impression).

## Conseils

- Un corps maillé ouvert depuis un STL exporte tous ses triangles, même s'il est dessiné simplifié.
