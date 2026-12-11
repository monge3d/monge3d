---
title: Your first part
related: [sketch, extrude, hole, edge-blend, chamfer]
---

# Votre première pièce

Esquissez un rectangle, extrudez-le, percez un trou, arrondissez une arête et enregistrez.

## 1. Commencer une esquisse

Dans l'onglet Accueil, cliquez sur **Esquisse**, cliquez sur un plan de référence comme XY, puis sur **OK**. **Terminer l'esquisse** remplace Esquisse. Voir [Esquisse](../commands/sketch.md).

## 2. Dessiner un rectangle

Cliquez sur **Rectangle**, cliquez un coin, puis le coin opposé. Appuyez sur Échap.

![Un rectangle dessiné dans l'esquisse](shots/firstpart/rectangle-drawn.png)

## 3. Terminer l'esquisse

Cliquez sur **Terminer l'esquisse** (Ctrl+Q). Le Navigateur de pièce affiche Sketch (1).

![L'esquisse après en être sorti](shots/firstpart/sketch-left.png)

## 4. Extruder

Cliquez sur **Extrusion** et cliquez une courbe du rectangle. Réglez les limites et cliquez sur **OK**. Voir [Extrusion](../commands/extrude.md).

![La section sélectionnée](shots/firstpart/section-picked.png)

![Le volume extrudé](shots/firstpart/extruded.png)

## 5. Ajouter un trou

1. Esquissez un point sur la face supérieure : **Esquisse**, cliquez la face, **OK**, **Point**, **Terminer l'esquisse**.
2. Sélectionnez le point et cliquez sur **Trou**.
3. Choisissez le type, la taille et la profondeur, puis cliquez sur **OK**.

Voir [Trou](../commands/hole.md).

![Une nouvelle esquisse sur la face supérieure](shots/firstpart/a-new-sketch.png)

## 6. Arrondir une arête

Cliquez sur **Arrondi d'arête**, cliquez une arête, tapez un **Rayon**, par exemple 5, et cliquez sur **OK**. Voir [Arrondi d'arête](../commands/edge-blend.md). Pour un biseau plat plutôt qu'un arrondi, utilisez [Chanfrein](../commands/chamfer.md).

## 7. Enregistrer

Onglet Fichier > **Enregistrer** (Ctrl+S). La pièce est enregistrée dans un fichier `.mprt`.

## Si vous changez d'avis

Double-cliquez sur Sketch (1) dans le Navigateur de pièce pour la modifier. Le volume suit quand vous terminez l'esquisse.

![La première esquisse en cours de modification](shots/firstpart/editing-the-sketch-again.png)
