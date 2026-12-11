---
title: Edit Reusable Component
command: edit-reusable-component
related: [reuse-library, insert-fastener, add-component]
---

# Modifier le composant réutilisable

Change le standard, la taille ou la longueur d'une pièce de la [Bibliothèque de réutilisation](reuse-library.md), par exemple une vis M6 qui doit devenir une M8.

Menu du composant, sur un composant qui affiche un membre de la bibliothèque.

![Modifier le composant réutilisable sur une vis](shots/fastenerlibrary/edit-reusable.png)

## Procédure

1. Ouvrez le menu d'une vis placée avec Insérer une fixation et choisissez Modifier le composant réutilisable.
2. Choisissez une autre Taille et une autre Longueur.
3. Cliquez sur OK.

## Paramètres

- **Standard** : les standards de la catégorie de la pièce.
- **Taille** : les tailles de ce standard.
- **Longueur** : les longueurs pour cette taille. Absente pour un écrou ou une rondelle.

Changer de standard ou de taille garde la taille et la longueur les plus proches dans le tableau.

## Résultat

OK remplace le composant par le nouveau membre. Il garde sa position et ses contraintes. La ligne d'état compte les contraintes qui n'ont trouvé aucune face sur la nouvelle pièce.

Les composants identiques restent inchangés, sauf si vous cochez **Remplacer toutes les occurrences dans l'assemblage** dans Paramètres. Il n'y a pas d'aperçu.

## Sur les réseaux et les symétries

Sur une occurrence de réseau ou une copie symétrique qui reprend la pièce de son original, OK remplace ensemble l'original, ses occurrences et ses copies symétriques. L'entrée est absente sur une copie symétrique qui a sa propre pièce.
