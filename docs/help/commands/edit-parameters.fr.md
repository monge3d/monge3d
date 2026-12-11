---
title: Editing features
command: [edit-parameters, edit-with-rollback, make-sketch-internal, make-sketch-external, suppress, break-link, reorder-before, reorder-after, make-current-feature, select-whole-branch, feature-group]
related: [delete, extrude, sketch]
---

# Modifier les fonctions

Cliquez avec le bouton droit sur une fonction dans le Navigateur de pièce, ou sur une face qu'elle a créée, pour la modifier. Les entrées qui ne s'appliquent pas sont grisées.

![Le menu d'une fonction dans le Navigateur de pièce](shots/dialogs/navigator-context-menu.png)

## Modifier les paramètres et Modifier avec retour arrière

Les deux rouvrent la boîte de dialogue de la fonction.

- **Modifier avec retour arrière** (double-clic) : montre la pièce telle qu'elle était avant la fonction, pour que vous sélectionniez ce à partir de quoi elle a été construite.
- **Modifier les paramètres** : garde la pièce finie à l'écran. Une référence dont la fonction ne peut pas dépendre est refusée à OK.

**Modifier l'esquisse** apparaît pour une fonction créée à partir d'une esquisse, comme une extrusion ou un trou.

## Rendre l'esquisse interne et Rendre l'esquisse externe

**Rendre l'esquisse interne** range une esquisse utilisée par une seule fonction sous cette fonction dans le Navigateur de pièce. **Rendre l'esquisse externe** la remet sur sa propre ligne. Un Trou garde ses points dans une esquisse interne.

## Désactiver

**Désactiver** écarte la fonction et ses dépendantes sans les supprimer. **Réactiver** les rétablit, avec les fonctions désactivées dont elles ont besoin. La case à cocher d'une ligne ou d'un groupe fait de même, en une seule étape d'annulation.

## Rompre le lien

Pour un corps lié : il cesse de suivre sa source et garde sa forme. Annuler, ou cocher Associatif dans sa boîte de dialogue, le lie à nouveau.

## Réordonner avant et Réordonner après

Sélectionnez la fonction avant ou après laquelle déplacer. Seuls les déplacements qui gardent les parents avant les enfants sont listés. Un déplacement que la pièce ne peut pas reconstruire est refusé, avec le nom des fonctions.

## Rendre la fonction courante

Ramène la pièce juste après cette fonction. Les fonctions suivantes sont grisées et les nouvelles s'insèrent ici. Rendez la dernière fonction courante pour revenir à la fin, ou faites glisser la barre de retour arrière dans le Navigateur de pièce.

## Sélectionner toute la branche

Sélectionne la fonction et toutes celles qui en dépendent, directement ou non.

## Groupe de fonctions

Rassemble les fonctions sélectionnées dans un groupe du Navigateur de pièce, imbriqué si elles font déjà partie d'un même groupe. Cliquez avec le bouton droit sur un groupe pour Désactiver, Masquer, Rendre courantes ou Supprimer ses fonctions, ou pour le Renommer, le placer dans un Groupe de fonctions ou le Dissocier. Le groupe affiche le nombre de fonctions qu'il contient.

## Le reste du menu

Masquer ou Afficher, Copier, Déplacer vers le calque, Renommer, Supprimer et Informations sont décrits dans [Objets](delete.md).
