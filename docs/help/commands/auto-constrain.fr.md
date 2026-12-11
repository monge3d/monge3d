---
title: Auto Constrain and relations found
command: [auto-constrain, relation-finder-settings, display-persistent-relations, create-persistent-relations]
related: [geometric-constraints, relax-dimensions, ignore-relation, sketch]
---

# Contrainte automatique et relations trouvées

Les relations **persistantes** sont enregistrées avec l'esquisse. Les relations **trouvées** sont recherchées à nouveau dans la géométrie avant chaque modification, par exemple une ligne horizontale, et tenues tant que vous ne les relâchez pas.

![La boîte de dialogue Contrainte automatique](shots/sketchderived/auto-constrain-dialog.png)

## Contrainte automatique

Ruban Esquisse > groupe Contraintes. Enregistre les relations trouvées entre les courbes sélectionnées.

- **Courbes à contraindre** : les courbes à examiner.
- **Contraintes à appliquer** : Coïncidence, Point sur courbe, Horizontale, Verticale, Parallélisme, Perpendicularité, Colinéarité, Tangence, Rayon égal. **Tout définir** et **Tout effacer**.
- **Paramètres** : **Tolérance de distance** (0,1 par défaut) et **Tolérance d'angle** (1 degré par défaut).

## Paramètres de recherche de relations

Groupe Résoudre. Règle les relations trouvées pendant l'édition.

- **Relations à rechercher** : la même liste, plus Symétrique par rapport aux axes de l'esquisse, avec **Tout définir** et **Tout effacer**.
- **Déduit pendant l'esquisse** : **Déduire la longueur égale** et **Déduire le rayon égal** donnent à une nouvelle courbe la longueur ou le rayon d'une autre.

## Créer des relations persistantes

Groupe Résoudre, désactivé par défaut. Activé, les relations déduites pendant le tracé sont enregistrées.

## Afficher les relations persistantes

Groupe Résoudre, activé par défaut. Affiche les symboles des relations persistantes.
