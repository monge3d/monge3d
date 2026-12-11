---
title: Bridge and Law Extension
command: [bridge, law-extension]
related: [bounded-plane, extend-sheet, through-curve-mesh]
---

# Liaison et extension par loi

Les deux créent une feuille à partir d'arêtes de feuille ou de courbes.

Onglet Surface > groupe Surface.

![La boîte de dialogue Surface de raccord](shots/surfacefill/bridge-dialog.png)

## Liaison

Relie deux arêtes ou courbes par une feuille.

- **Arêtes** : **Sélectionner l'arête 1** et **Sélectionner l'arête 2**. **Inverser l'arête 2** parcourt la seconde arête dans l'autre sens.
- **Forme** : **Continuité de l'arête 1** et **Continuité de l'arête 2** : **G0 (position)**, **G1 (tangence)** (par défaut) ou **G2 (courbure)**.
- **Direction d'écoulement** (G1 ou G2) : **Perpendicularité** à l'arête (par défaut), **Isoparamétrique** le long de la ligne isoparamétrique de la face, ou **Non défini**, vers l'autre arête. Non défini est refusé lorsque l'autre arête est derrière la face ou à côté.
- **Contrôle de tangente** (G1 ou G2) : **Constant**, une amplitude par arête (**Constante de l'arête 1**, **Constante de l'arête 2**, 1 par défaut), ou **Linéaire**, une valeur de début et une de fin (**Début de l'arête 1**, **Fin de l'arête 1**, et de même pour l'arête 2).
- **Limite d'arête** : **Début de l'arête 1 %**, **Fin de l'arête 1 %**, **Début de l'arête 2 %**, **Fin de l'arête 2 %** (0 % et 100 % par défaut).
- **Décalage** : **Décalage de l'arête 1 %** et **Décalage de l'arête 2 %** déplacent la partie raccordée le long de chaque arête, en pourcentage de sa longueur. Ce qui dépasse l'extrémité est coupé.

## Extension par loi

Crée une feuille réglée à partir d'une courbe ou d'arêtes de feuille.

- **Type** : **Face** mesure l'angle depuis la face de l'arête (0 la prolonge, 90 lui est normal) ; **Vecteur** depuis un vecteur.
- **Courbe de base** : **Sélectionner une courbe**.
- **Face** (type Face) : **Sélectionner une face** définit la face depuis laquelle l'angle est mesuré, lorsqu'une arête borde deux faces ou pour une courbe posée sur une face.
- **Vecteur de référence** (type Vecteur), avec **Inverser la direction**.
- **Loi de longueur** et **Loi d'angle** : de 0 au début de la courbe à 1 à sa fin. Valeurs par défaut : 10 mm et 0.
- **Côté** : **Côté du prolongement** vaut **Un côté**, **Symétrique**, ou **Asymétrique** avec une **Loi de longueur de l'autre côté**.

**Type de loi** :

- **Constant** : une seule **Valeur**.
- **Linéaire** : de **Début** à **Fin**.
- **Cubique** : de **Début** à **Fin**, à tangente nulle aux deux extrémités.
- **Par équation** : une **Fonction** du **Paramètre** (t par défaut, de 0 à 1), par exemple `10 + 5 * sin(180 * t)`. Les expressions de la pièce sont utilisables.
- **Par courbe de loi** : la distance entre la courbe sélectionnée par **Sélectionner la courbe de loi** et la ligne sélectionnée par **Sélectionner la ligne de base**. **Inverser la direction** part de l'extrémité de la ligne. La courbe doit couvrir toute la ligne, une seule fois.
- **Multi-transition** : des **Points** le long de la courbe (de 2 à 9, 3 par défaut), chacun à un **Emplacement** en pourcentage, avec une **Transition** vers le suivant : **Constant**, **Linéaire**, **Raccord** ou **Minimum/Maximum**.

Une longueur qui tombe à 0 ou en dessous est refusée, avec l'endroit indiqué.
