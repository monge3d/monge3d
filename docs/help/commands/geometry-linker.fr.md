---
title: Geometry Linker and Assembly Features
command: [geometry-linker, interpart-link-browser, promote-body, assembly-cut]
related: [make-work-part, unite, add-component]
---

# Lien de géométrie et fonctions d'assemblage

Lien de géométrie copie une géométrie d'un composant dans la pièce de travail et la garde liée à sa source. Promouvoir le corps et Enlèvement de matière d'assemblage modifient les corps dans l'assemblage seulement, pas dans les pièces.

Onglet Assemblages > groupe Général.

![La boîte de dialogue Lien de géométrie](shots/geometrylinker/linker-dialog.png)

## Lien de géométrie

Définissez d'abord la pièce réceptrice comme pièce de travail.

- **Type** : Corps, Face, Courbe composite, Référence, Esquisse ou Point.
- Sélectionnez l'objet dans la fenêtre graphique, le Navigateur d'assemblage ou la liste.
- **Paramètres** > **Associatif** : conserve le lien. Décoché, la copie est simple.
- **Figer à l'horodatage courant** : garde la copie telle qu'est la source maintenant.
- **Rendre la position indépendante** : ignore l'emplacement du composant source.

**Rompre le lien**, dans le menu d'une fonction liée, conserve la géométrie et cesse de suivre la source.

## Navigateur de liens entre pièces

**Liens à afficher** : Tous dans la session ou Dans la pièce affichée. Chaque lien indique **Pièce**, **Objet**, **Pièce source** et **État** : à jour, périmé, rompu, source non chargée, ou lien rompu par l'utilisateur. **Mettre à jour** actualise un lien ; **Rompre le lien** le rompt.

## Promouvoir le corps

Menu Plus, avec l'assemblage comme pièce de travail. **Corps** : les corps ou composants à copier dans l'assemblage, pour que les fonctions d'assemblage puissent les modifier.

## Enlèvement de matière d'assemblage

Menu Plus, avec l'assemblage comme pièce de travail. **Cible** : les corps à découper. **Outil** : les corps qui découpent. Les cibles sont promues ; les pièces ne changent pas.

Les fonctions d'assemblage se trouvent dans le dossier Fonctions d'assemblage du Navigateur d'assemblage.
