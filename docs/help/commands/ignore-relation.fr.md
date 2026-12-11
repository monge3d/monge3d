---
title: Ignore Relation
command: ignore-relation
related: [geometric-constraints, solve, sketch]
---

# Ignorer la relation

Empêche l'esquisse de trouver une relation que la géométrie se trouve vérifier, par exemple deux droites parallèles.

Ruban Esquisse > groupe Résoudre.

![Une relation trouvée ignorée](shots/sketchrelax/ignored-relation.png)

## Ignorer

1. Sélectionnez les courbes.
2. Choisissez Ignorer la relation. La commande reste active jusqu'à Échap ou un autre outil.
3. Cliquez le symbole d'une relation trouvée.

Ou choisissez **Ignorer la relation** dans le menu d'une relation trouvée, dans la fenêtre graphique ou le Navigateur d'esquisse.

## Voir et supprimer

Courbes sélectionnées, une relation ignorée affiche son symbole suivi de `*`. Choisissez **Supprimer** sur ce symbole pour qu'elle soit de nouveau trouvée. Le Navigateur d'esquisse la liste avec l'état Ignoré.

## Effets

- Contrainte automatique ne la crée pas.
- Une droite qui n'est plus colinéaire reçoit sa propre contrainte Horizontale ou Verticale.
- Supprimer une courbe supprime ses relations ignorées.
