---
title: Your first assembly
related: [add-component, assembly-constraints, measure]
---

# Votre premier assemblage

Placez deux pièces dans un assemblage et contraignez-les.

## 1. Créer les pièces

Créez chaque pièce séparément (onglet Fichier > **Nouveau**, **Bloc**, **Enregistrer sous…**) et laissez-les toutes deux ouvertes.

## 2. Créer l'assemblage

Onglet Fichier > **Nouveau**, choisissez le modèle Assemblage et cliquez sur **OK**. Ouvrez l'onglet Assemblages.

## 3. Ajouter les composants

1. Cliquez sur **Ajouter un composant** (groupe Composant).
2. Cliquez une pièce dans la liste Pièces chargées. Si aucun point n'est désigné, elle est placée à l'origine.
3. Cliquez sur **OK**, et recommencez pour la seconde pièce. **Ouvrir…** charge une pièce qui n'est pas encore ouverte.

![Le premier composant, prévisualisé avant OK](shots/assembly/add-component-casing.png)

Voir [Ajouter un composant](../commands/add-component.md).

## 4. Les contraindre

1. Cliquez sur **Contraintes d'assemblage** (groupe Position du composant). Le type est Contact Aligner.
2. Sélectionnez une face de chaque composant et cliquez sur **Appliquer**. Le second se déplace jusqu'à ce que les faces se touchent.

![Deux faces sélectionnées pour un Contact Aligner](shots/assemblyconstraints/touch-picked.png)

Choisissez ensuite un autre type, par exemple **Concentrique** sur deux arêtes circulaires, et cliquez sur **Appliquer**. Cliquez sur **OK** pour terminer.

![Après une contrainte Concentrique](shots/assemblyconstraints/concentric.png)

Voir [Contraintes d'assemblage](../commands/assembly-constraints.md).

## 5. Vérifier

[Mesurer](../commands/measure.md) (onglet Analyse) donne la distance entre deux composants.

## 6. Enregistrer

Onglet Fichier > **Tout enregistrer** enregistre l'assemblage et chaque pièce modifiée. **Enregistrer les pièces…** vous laisse choisir celles à enregistrer.
