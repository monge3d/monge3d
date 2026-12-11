---
title: Shell
command: shell
related: [extrude, edge-blend, draft]
---

# Coque

Évide un volume à une épaisseur de paroi, ouvert là où vous retirez des faces, ou fermé.

Onglet Accueil > groupe Fonction.

![Coque en aperçu sur un bloc](shots/detail/shell-preview.png)

## Procédure

1. Choisissez Coque.
2. Sélectionnez la face supérieure d'un bloc.
3. Saisissez une épaisseur, par exemple 2.
4. Cliquez sur OK. Le bloc devient une boîte ouverte.

## Type

- **Retirer les faces puis creuser** : les faces sélectionnées sont retirées.
- **Coque de toutes les faces** : laisse une cavité fermée.

## Face à percer

**Sélectionner une face** : les faces à retirer. Les faces voisines tangentes suivent, si bien qu'un bord arrondi part en entier.

## Corps à évider

**Sélectionner un corps** : le corps à évider.

## Épaisseur

**Épaisseur** doit être positive. **Inverser la direction** place la paroi à l'extérieur : le corps grossit.

## Épaisseur alternative

Donne une autre épaisseur à certaines faces.

- **Sélectionner une face** : les faces de l'ensemble.
- **Thickness 1, 2...** : l'épaisseur de l'ensemble.
- **Ajouter un ensemble** commence un autre ensemble. La **Liste** montre chaque ensemble, à modifier ou à supprimer.

Une face ne peut pas appartenir à deux ensembles.

## Aperçu

**Aperçu** montre le résultat. **Afficher le résultat** l'applique sans fermer la boîte de dialogue.

## Conseils

- Arrondissez les arêtes avec [Arrondi d'arête](edge-blend.md) avant de creuser pour obtenir une cavité arrondie.
- Faites un clic droit sur une face et choisissez Coque pour commencer avec cette face sélectionnée.
