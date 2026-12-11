---
title: Part Families
command: [part-families, part-family-update, family-report]
related: [add-component, new-component, reuse-library]
---

# Familles de pièces

Crée de nombreuses pièces à partir d'un modèle, par exemple des vis de chaque longueur. Les colonnes sont des expressions ou des fonctions ; les lignes sont les membres.

Onglet Outils > groupe Utilitaires.

![Le tableau Familles de pièces d'un bloc](shots/partfamilies/table.png)

## Procédure

1. Dans une pièce, donnez un nom à une cote, par exemple len.
2. Ouvrez Familles de pièces, ajoutez len comme colonne et ajoutez les lignes B10, B20 et B30 avec len à 10, 20 et 30.
3. Cliquez sur Créer les pièces.

## Colonnes du tableur

Sélectionnez dans **Colonnes disponibles** (des expressions, ou des fonctions quand le type est Fonctions) et cliquez sur **Ajouter une colonne**. **Colonnes choisies** les liste ; **Retirer** en retire une.

Dans une colonne de fonction, **Oui** conserve la fonction, **Non** la supprime, vide suit le modèle.

## Paramètres

**Dossier d'enregistrement de la famille** : où les membres sont écrits. À côté du modèle s'il est vide.

## Membres

Une ligne par membre : **Nom du membre**, **Description** et une valeur par colonne. Modifiez avec **Ajouter une ligne**, **Copier la ligne**, **Supprimer la ligne** et **Coller des lignes** (des lignes collées depuis un tableur : les expressions d'abord, puis les fonctions).

- **Vérifier la pièce** : construit les lignes choisies et signale les échecs.
- **Créer les pièces** : écrit les membres. **Mettre à jour les pièces** les réécrit.
- **Enregistrer la famille** : enregistre le tableau dans le modèle.

## Dans un assemblage

[Ajouter un composant](add-component.md) sur un modèle ouvre **Choisir un membre de la famille** : affinez avec **Attributs de la famille**, choisissez dans **Membres correspondants**.

- **Rapport de famille** (onglet Assemblages > groupe Composant > Plus) : les membres présents dans l'assemblage et ceux qui sont périmés.
- **Mise à jour de la famille de pièces** : reconstruit les membres périmés et remplace ceux dont les critères désignent maintenant un autre membre, en gardant les contraintes.
