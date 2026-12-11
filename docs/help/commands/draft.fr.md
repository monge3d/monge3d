---
title: Draft
command: draft
related: [shell, extrude, edge-blend]
---

# Dépouille

Incline des faces d'un angle par rapport à une direction de tirage, pour qu'une pièce moulée ou coulée sorte de son outillage.

Onglet Accueil > groupe Fonction. Nécessite un corps volumique.

![Dépouille en aperçu sur un bloc](shots/detail/draft-preview.png)

## Procédure

1. Choisissez Dépouille.
2. Sélectionnez la face inférieure d'un bloc comme face fixe.
3. Sélectionnez les quatre faces latérales.
4. Tapez un angle, par exemple 3, et cliquez sur OK.

## Type

- **Face** : chaque face pivote autour de la ligne où elle rencontre une face fixe.
- **Arête** : chaque arête sélectionnée reste en place et la face qui en part pivote autour d'elle.

## Direction de tirage

Laissez **Définir le vecteur** vide pour utiliser la normale à la face fixe (ZC pour le type Arête). **Inverser la direction** la retourne.

## Arêtes fixes

Type Arête uniquement, à la place des deux groupes suivants. **Sélectionner une arête** désigne les arêtes de l'ensemble courant, avec son **Angle 1**, **Angle 2**... et **Ajouter un ensemble**, comme dans Faces à dépouiller.

## Références de dépouille

**Sélectionner la face fixe** : une face plane ou un plan de référence. Les faces pivotent là où elles la rencontrent.

## Faces à dépouiller

- **Sélectionner une face** : les faces à incliner. Les faces tangentes suivent.
- **Angle 1**, **Angle 2**... : l'angle de l'ensemble courant, en degrés, non nul, 10 par défaut.
- **Ajouter un ensemble** donne un autre angle à d'autres faces. La **Liste** montre chaque ensemble avec son angle et son nombre de faces.

Une face ne peut pas appartenir à deux ensembles.

## Aperçu

**Aperçu** montre le résultat. **Afficher le résultat** l'applique sans fermer la boîte de dialogue.

## Conseils

- Faites la dépouille avant d'arrondir les arêtes.
- Si les flancs penchent du mauvais côté, utilisez Inverser la direction.
