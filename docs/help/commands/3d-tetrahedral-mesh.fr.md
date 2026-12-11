---
title: 3D Tetrahedral Mesh
command: 3d-tetrahedral-mesh
related: [new-study, solve, fixed-constraint]
---

# Maillage tétraédrique 3D

Découpe chaque corps solide de l'étude en tétraèdres, les éléments sur lesquels les contraintes sont calculées.

Application Simulation, onglet Accueil > groupe Maillage.

**OK** garde les réglages et maille aussitôt. **Arrêter** garde les réglages et les corps déjà maillés.

![La boîte Maillage tétraédrique 3D](shots/simulation/mesh-dialog.png)

## Procédure

1. Choisissez Maillage tétraédrique 3D.
2. Gardez Taille d'élément automatique et appuyez sur OK.
3. Regardez le nœud Maillage du navigateur : il donne les statistiques et les corps en échec.

## Propriétés des éléments

**Type** : tétraèdres paraboliques, 10 nœuds.

## Paramètres du maillage

- **Taille d'élément automatique** : la diagonale d'une boîte englobant tous les corps de l'étude, divisée par 20. Un corps mince reçoit une taille plus petite, affichée dans le champ.
- **Taille des éléments** : votre propre taille, dans l'unité de longueur de la pièce, quand l'automatique est décoché. La plus petite taille d'élément en vaut le centième.
- **Angle d'ouverture au centre** : Grossière (par défaut), Moyen ou Fine. Chaque élément couvre environ 75, 50 ou 24 degrés d'une courbe.
- **Taux de croissance** : rapport de taille entre deux couches successives, supérieur à 1 et au plus 2. Par défaut 1,85.

## Contrôle du maillage

Affine le maillage aux endroits choisis :

- **Sélectionner une face** et **Taille sur la face**.
- **Sélectionner une arête** et **Taille sur l'arête**.

Une taille sur face et une taille sur arête par boîte. Une étude d'assemblage n'a pas de taille sur arête.

## Conseils

- Des éléments plus petits donnent des contraintes plus exactes, mais le calcul est plus long et demande plus de mémoire.
- La ligne d'état compte les corps, par exemple Meshing body 3 of 12.
- Un corps en échec est nommé dans le nœud Maillage du navigateur. L'étude ne se résout pas tant qu'il n'est pas maillé.
- Double-cliquez sur le nœud Maillage pour modifier les réglages.
