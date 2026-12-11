---
title: Loads
command: [force, pressure, torque, bearing, gravity]
related: [fixed-constraint, new-study, solve]
---

# Chargements

Force, Pression, Couple et Palier s'appliquent sur des faces. Gravité s'applique à chaque corps de l'étude.

Application Simulation, onglet Accueil > groupe Chargements et conditions.

Les unités suivent la pièce : N, MPa et N·mm dans une pièce en millimètres ; lbf, psi et lbf·in dans une pièce en pouces. Une valeur saisie avec son unité, comme `1 kN` ou `5 bar`, est convertie.

![La boîte de dialogue Force](shots/simulation/force-dialog.png)

## Procédure

1. Choisissez Force et sélectionnez la face sur laquelle la charge appuie.
2. Saisissez 1000 et choisissez une direction.
3. Cliquez sur OK. La charge est dessinée par des flèches sur la face.

## Objets du modèle

**Sélectionner une face** : les faces sur lesquelles la charge s'applique.

## Force

- **Type** : Amplitude et direction, Normale ou Composants.
- Amplitude et direction : **Force** (1000 N par défaut), **Définir le vecteur** (-ZC par défaut) et **Inverser la direction**.
- Normale : **Force** selon la normale à la face.
- Composants : **Composante X**, **Composante Y** et **Composante Z**.

La force est répartie uniformément sur les faces. Une force nulle est refusée.

## Amplitude

Pression et Couple.

- **Pression** : appuie selon les normales aux faces.
- **Couple** : fait tourner des faces cylindriques coaxiales autour de leur axe, selon la règle de la main droite.

Une valeur nulle est refusée.

## Palier

Sélectionnez des faces cylindriques coaxiales, puis donnez la **Force** et une direction perpendiculaire à leur axe (**Définir le vecteur**, -ZC par défaut). La force appuie sur la moitié des faces vers laquelle elle pointe, en P cos(thêta) selon leur normale (**Répartition** : Sinusoïdale, sur 180°). Selon l'axe, elle est refusée. La force doit être positive : utilisez **Inverser la direction** pour appuyer dans l'autre sens.

## Accélération

Gravité.

- **Type** : Amplitude et direction, ou Composants.
- Amplitude et direction : **Accélération** (gravité standard par défaut), **Direction** (-ZC par défaut) et **Inverser la direction**.
- Composants : **Composante X**, **Composante Y** et **Composante Z**.

## Conseils

- Double-cliquez sur un chargement dans le navigateur pour le modifier.
- Désactiver, dans le menu d'un chargement ou d'une condition limite, l'exclut de la résolution ; Réactiver le rétablit.
- Modifier un chargement ou une condition limite après la résolution rend les résultats périmés.
