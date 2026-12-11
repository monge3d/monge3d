---
title: Flat Pattern and Flat Solid
command: [flat-pattern, flat-solid, export-flat-pattern]
related: [tab, bend, base-view]
---

# Développé et volume à plat

**Volume à plat** déplie une pièce de tôlerie en un corps séparé. **Développé** trace le flan en courbes : contour, axes de pli et lignes tangentes de pli. **Exporter le développé** les écrit dans un fichier DXF.

Onglet Tôlerie > groupe Développé.

Les longueurs de pli dépendent du rayon de pli, de l'épaisseur et du coefficient de fibre neutre des [Préférences de tôlerie](tab.md#sheet-metal-preferences).

![Le développé d'une patte et d'un bord tombé](shots/sheetmetal-flat/sheetmetal-flat-pattern.png)

## Face fixe ou Face supérieure

Face fixe pour Volume à plat, Face supérieure pour Développé. **Sélectionner une face** : une face plane qui garde sa place. Sans sélection, le dessus de la patte de base est pris.

## Orientation

**Méthode d'orientation** : **Par défaut**, ou **Arête** pour aligner une arête droite sur X, choisie avec **Sélectionner une arête**.

## Paramètres

**Figer à l'horodatage courant** : les fonctions suivantes ne modifient pas le résultat.

## Aperçu

**Aperçu** montre le résultat. **Afficher le résultat** l'applique sans fermer la boîte.

## Exporter le développé

- **Fichier de sortie** > **Nom du fichier** : le fichier DXF, par défaut le nom de la pièce suivi de `_flat`.
- **Développé** : le dernier développé de la pièce est écrit. Créez-en un d'abord avec Développé.
- **Types de géométrie du développé** : le contour est toujours écrit. Axes de pli vers le haut, Axes de pli vers le bas, Lignes tangentes de pli et Courbes de découpe intérieures sont cochés par défaut.

## Conseils

- Dans une mise en plan, [Vue de base](base-view.md) propose les développés dans Vue du modèle à utiliser.
