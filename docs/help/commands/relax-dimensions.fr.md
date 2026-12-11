---
title: Relax, Mechanism Mode and Animate Dimension
command: [relax-dimensions, relax-relations, mechanism-mode, alternate-solution, animate-dimension]
related: [auto-constrain, quick-dimension, geometric-constraints, ignore-relation]
---

# Relâcher, Mode mécanisme et Animer la cote

Déformez une esquisse en la faisant glisser, déplacez-la comme un mécanisme articulé, ou faites varier une cote entre deux valeurs.

![Une cote qui cède pendant qu'on fait glisser une courbe](shots/sketchrelax/relax-dimensions-dragging.png)

## Relâcher les relations

Bascule du groupe Résoudre, désactivée par défaut. Le glissement libère les relations de ce que vous faites glisser. Une relation persistante rompue par le glissement est supprimée et nommée dans la ligne d'état ; Annuler la rétablit. Fixe, Longueur constante, Angle constant et les copies ne se relâchent jamais.

Cliquez sur le symbole d'une relation pour ne relâcher que celle-ci ; cliquez à nouveau pour la maintenir.

## Relâcher les cotes

Bascule du groupe Résoudre, désactivée par défaut. Les cotes cèdent pendant le glissement et s'affichent en magenta. À la fin, elles prennent la valeur mesurée.

## Mode mécanisme

Bascule du groupe Résoudre. À l'activation, **Oui** enregistre les relations déduites de l'esquisse dans son état actuel, **Non** n'en enregistre aucune. Faites glisser une manivelle : le mécanisme suit en gardant ses longueurs.

## Autre solution

Groupe Contraintes. Bascule la cote ou la relation sélectionnée, ou la dernière créée, vers son autre solution.

## Animer la cote

Groupe Contraintes. Fait varier une cote entre deux valeurs sans modifier l'esquisse.

- **Cote** : celle sélectionnée par défaut.
- **Limites** : **Limite inférieure**, **Limite supérieure** et **Pas/cycle**.
- **Affichage** : **Afficher les cotes** pendant l'animation.

**OK** ou **Appliquer** lance l'animation. **Arrêter** la termine et rétablit l'esquisse.
