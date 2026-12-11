---
title: Vibration Modes
command: [vibration-modes, next-mode, previous-mode]
related: [new-study, results, solve, fixed-constraint]
---

# Modes vibratoires

Calcule les fréquences propres d'une pièce et sa déformée pour chacune. Choisissez **Modes vibratoires** comme Type d'analyse dans [Nouvelle étude](new-study.md). Chaque corps demande un matériau.

Pas de chargement. Les contraintes sont facultatives : une pièce non contrainte donne d'abord ses mouvements de corps rigide, marqués **rigid**. Un Déplacement imposé maintient ses composantes à zéro.

![Le premier mode vibratoire](shots/simulation-modal/mode-1.png)

## Procédure

1. Choisissez Nouvelle étude, réglez Type d'analyse sur Modes vibratoires et donnez un matériau au corps.
2. Créez le maillage et, si la pièce est tenue, ses contraintes.
3. Choisissez Résoudre, puis parcourez les modes dans l'onglet Résultats.

## Méthode des valeurs propres

Réglée dans [Nouvelle étude](new-study.md) : **Nombre de modes voulus** (6 par défaut, 200 au plus) et **Plage de fréquences**.

## Résoudre

Le nœud Solution nomme les corps libres et compte les modes rigides. Un modèle trop grand pour la mémoire est refusé.

## Mode

Onglet Résultats :

- **Mode** : le mode affiché, par exemple « Mode 2, 835.4 Hz ». **Mode précédent** et **Mode suivant** passent d'un mode à l'autre.
- **Définir le résultat** : amplitude du déplacement, X, Y ou Z, mise à l'échelle sur un maximum de 1. Pas de contrainte.
- **Animer** fait osciller la déformée.

## Tableau des fréquences

Le nœud Résultats liste chaque mode avec sa fréquence en Hz et sa part de masse effective selon X, Y et Z, avec une ligne de total. Cliquez sur une ligne pour afficher ce mode. Une grande part selon un axe signifie qu'un mouvement selon cet axe excite facilement le mode.

## Conseils

- Pour changer le nombre de modes, utilisez Modifier les attributs de la solution sur la ligne Solution.
