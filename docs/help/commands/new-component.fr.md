---
title: New Component and Component Edits
command: [new-component, new-parent, make-unique, replace-component, edit-criteria, deform-component, component-properties, pack]
related: [add-component, make-work-part, part-families]
---

# Nouveau composant et modifications de composant

Créez des composants, changez la pièce qu'utilise un composant et réglez ses propriétés.

Onglet Assemblages > groupe Composant (Nouveau composant, Nouveau parent) et son menu Plus (Remplacer le composant, Rendre unique). Les autres commandes sont dans le menu d'un composant.

![La boîte de dialogue Nouveau composant](shots/assemblynew/new-component-dialog.png)

## Nouveau composant

Ajoute à l'assemblage une nouvelle pièce vide, à concevoir en place.

- **Nom** : le fichier de la nouvelle pièce.
- **Objet** : facultatif. Les corps sélectionnés de la pièce de travail y sont déplacés.
- **Nom du composant** : le nom du fichier par défaut.
- **Paramètres** > **Origine du composant** : WCS ou Absolu.
- **Supprimer les objets d'origine** : quand des corps sont sélectionnés.

## Nouveau parent

Crée un nouvel assemblage qui contient l'assemblage affiché. **Nom** : son fichier.

## Remplacer le composant

- **Composants à remplacer**.
- **Pièce de remplacement** : parmi les **Pièces chargées** ou depuis un **Fichier de pièce**.
- **Paramètres** > **Conserver les relations** : garde les contraintes quand c'est possible.
- **Remplacer toutes les occurrences dans l'assemblage**.
- **Nom du composant** : Conserver, ou Comme spécifié avec un **Nom**.
- **Ensemble de référence** : Conserver, Modèle, Pièce entière ou Vide.

**Modifier les critères**, sur un membre de famille de pièces, ouvre Remplacer le composant pour choisir un autre membre.

## Rendre unique

Donne aux composants sélectionnés leur propre copie de la pièce. **Nommer les pièces uniques** nomme chaque copie.

## Déformer le composant

Ouvre l'onglet **Déformer** de Propriétés du composant : des valeurs d'expressions propres à ce composant, par exemple un ressort à deux longueurs.

## Propriétés du composant

Onglets **Général**, **Assemblage**, **Paramètres**, **Déformer**, **Fichier de pièce**, **Attributs** et **Masse**.

- Général : **Nom du composant**, **Référence seule**, **Non coupé**, **Remplacement de couleur**, **Translucidité**.
- Paramètres : la suppression.
- Masse : masse, volume, aire et centre géométrique.

## Regrouper

**Regrouper** affiche les composants identiques sur une seule ligne avec leur nombre. **Dégrouper** les liste de nouveau.
