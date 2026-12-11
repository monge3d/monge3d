---
title: Insert Fastener
command: insert-fastener
related: [reuse-library, edit-reusable-component, add-component, assembly-constraints]
---

# Insérer une fixation

Place une vis, une rondelle et un écrou dans un trou d'un assemblage et les contraint.

Onglet Assemblages > groupe Composant, ou la [Bibliothèque de réutilisation](reuse-library.md). Demande un assemblage avec des composants.

Sélectionnez la paroi cylindrique d'un trou, puis choisissez la commande. La longueur de la vis est déduite de la matière le long de l'axe du trou (l'empilage).

![Insérer une fixation dans un trou fraisé](shots/fastenerlibrary/fastener-countersunk-dialog.png)

## Procédure

1. Affichez un assemblage avec une pièce percée d'un trou et une pièce à fixer sur elle.
2. Sélectionnez la paroi du trou, puis choisissez Insérer une fixation.
3. Vérifiez la taille et la longueur, puis cliquez sur OK.

## Fixation

- **Vis** : une fraisure à 90 degrés ne propose que des vis à tête fraisée (ISO 10642).
- **Taille** : les tailles qui ne dépassent pas le trou. La plus grande est proposée. Un trou de 6,6 mm comme un trou de 6 mm reçoit une M6.
- **Longueur** : pour un trou débouchant, la plus courte longueur normalisée qui couvre l'empilage, la rondelle, l'écrou et deux pas.

## Paramètres

- **Rondelle** et **Écrou** : pour un trou débouchant.
- **Inverser la direction** : place la vis de l'autre côté. Pas pour un trou borgne.

Une vis à tête fraisée se loge dans la fraisure, sans rondelle. Un trou borgne ou taraudé reçoit la vis seule, dimensionnée d'après le filetage.

## Résultat

Chaque pièce reçoit une contrainte Déduire le centre ou l'axe vers le trou et une contrainte Aligner vers sa face. Un message s'affiche quand aucune taille ne convient.
