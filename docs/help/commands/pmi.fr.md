---
title: PMI Dimensions
command: [pmi, rapid, linear, radial, angular, thickness, arc-length, ordinate, hole-and-thread-callout, edit-annotation-plane, pmi-preferences]
related: [feature-control-frame, quick-dimension, base-view]
---

# Cotes PMI

Pose des cotes, des tolérances et des notes sur le modèle 3D. Les PMI sont écrites dans le STEP et peuvent être affichées sur une mise en plan.

Activez **Application > PMI**, puis onglet PMI > groupe Cote. Le Navigateur PMI liste les vues du modèle et les PMI. Nécessite un corps solide.

![Une cote Rapide posée sur une arête](shots/pmi/rapid-edge.png)

- **Rapide** : le type suit la sélection. Une arête droite donne une longueur, un cylindre son diamètre.
- **Linéaire** : **Méthode** Déduit, Horizontale, Verticale ou Point à point.
- **Radiale** : diamètre (Diamétrale) ou rayon (Radiale).
- **Angulaire** : entre deux arêtes ou deux faces.
- **Chanfrein** : une face de chanfrein à 45 degrés, avec une face de référence facultative. Sans tolérance.
- **Épaisseur** : la paroi d'une face jusqu'à l'autre côté.
- **Longueur d'arc** : le long d'un arc.
- **Ordonnée** : depuis une origine, Horizontale ou Verticale.
- **Légende de trou et de filetage** : taille, profondeur et filetage d'un [Trou](hole.md), affichés dans son groupe **Légende**.

## Procédure

1. Choisissez **Application > PMI**.
2. Choisissez **Rapide** et sélectionnez une arête de la pièce.
3. Cliquez à l'emplacement de la cote. Appuyez sur Échap pour terminer.

## Références

Les objets mesurés. S'ils disparaissent, la cote est listée comme conservée dans le Navigateur PMI, à réassocier.

## Origine

La cote repose sur un plan d'annotation. **Plan alternatif** passe d'un plan possible à l'autre. **Verrouiller le plan** garde le plan courant. Cliquez sur un plan en pointillés pour l'utiliser. **Définir le plan** prend le plan d'une face plane. Cliquez pour placer la cote.

## Modifier le plan d'annotation

**PMI > Affichage > Modifier le plan d'annotation**, ou le menu de la PMI, déplace une PMI sur un autre plan. Les attaches et les valeurs sont conservées.

## Préférences PMI

**Fichier > Préférences PMI**, avec PMI activé. S'applique aux nouvelles PMI seulement.

- **Affichage du plan d'annotation** : Tous les plans disponibles, Plan actif seulement ou Aucun.
- **Afficher les PMI perpendiculaires au plan de vue** : affiche les PMI vues par la tranche.
- **Décimales** et **Type de tolérance** avec ses écarts.
- **Première lettre des références** : la première lettre de référence.

## Mesure

**Méthode** : le type déduit pour Rapide, ou les méthodes de la commande. **Valeur** : la valeur mesurée.

## Tolérance

**Type** : Sans tolérance, Bilatérale égale, Bilatérale, Unilatérale +, Unilatérale -, Limites ou Basique, avec **Tolérance supérieure** et **Tolérance inférieure** selon le cas. **Décimales**.
