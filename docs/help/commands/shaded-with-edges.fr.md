---
title: Rendering Style and Background
command: [shaded-with-edges, shaded, wireframe-with-dim-edges, wireframe-with-hidden-edges, static-wireframe, background, face-analysis]
related: [lights, face-curvature]
---

# Style de rendu et arrière-plan

Réglez la façon dont les corps sont dessinés.

Onglet Affichage > groupe Style, ou clic droit dans le vide.

![Analyse de face colorant les faces selon leur dépouille](shots/viewtools/face-analysis.png)

## Styles

- **Ombré avec arêtes** : faces et arêtes visibles.
- **Ombré** : faces seules.
- **Filaire avec arêtes estompées** : arêtes cachées fines et grises.
- **Filaire avec arêtes cachées** : arêtes visibles seules.
- **Filaire statique** : toutes les arêtes.
- **Studio** : la scène de l'onglet Rendu ; voir [Scène et lumières](lights.md).

## Arrière-plan

**Arrière-plan** ouvre Modifier l'arrière-plan. **Vues ombrées**, **Type** : Dégradé (deux couleurs de haut en bas) ou Simple.

## Analyse de face

**Analyse de face** colore les faces selon leur dépouille par rapport à l'axe ZC du WCS : vert au-delà de l'angle limite, rouge en deçà de l'opposé de cet angle, jaune entre les deux. Cliquez à nouveau pour la désactiver. Pour d'autres directions, utilisez Analyse de dépouille dans [Analyse de forme](face-curvature.md).
