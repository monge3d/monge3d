---
title: Import DXF
command: import-dxf
related: [project-curve, import-step, sketch]
---

# Importer un DXF

Ajoute les courbes d'un fichier DXF à l'esquisse en cours d'édition.

Ruban Esquisse > groupe Inclure. Uniquement dans une esquisse.

![La boîte de dialogue Importer un DXF avec deux calques](shots/sketchderived/import-dxf-dialog.png)

Choisissez la commande, puis le fichier. Un DXF binaire est refusé : enregistrez-le d'abord en DXF ASCII.

## Fichier

**Nom du fichier** : le fichier. **Unités** : l'unité du fichier, lue dans celui-ci, sinon millimètres par défaut. Un fichier en pouces lu en millimètres arrive 25,4 fois trop petit.

## Calques

Seuls les calques cochés sont repris. Tous sont cochés au départ. Chacun affiche son nombre de courbes.

## Ce qui est lu

- Lus : droites, arcs, cercles, ellipses, polylignes avec arrondis (bulges), splines, points et blocs (éclatés).
- Ignorés : textes, hachures, cotes et courbes hors du plan de l'esquisse.

Les extrémités distantes de moins de 0,0001 mm sont raccordées, pour qu'un contour fermé puisse être extrudé. La ligne d'état indique les courbes, les boucles, les extrémités libres et ce qui a été ignoré.
