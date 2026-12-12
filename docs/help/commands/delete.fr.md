---
title: Delete, Rename, Copy, Cut, Paste, Information
command: [delete, rename, copy, cut, paste, information]
related: [edit-parameters, add-component]
---

# Supprimer, Renommer, Copier, Couper, Coller, Informations

Menus contextuels des fonctions, des corps et des composants, dans les navigateurs et la fenêtre graphique. Ils agissent sur l'objet cliqué avec le bouton droit, et sur le reste de la sélection quand c'est possible.

![Supprimer nomme les fonctions qui dépendent de celle supprimée](shots/dialogs/delete-names-the-dependents.png)

## Supprimer

**Supprimer** (Ctrl+D ou Suppr) supprime des fonctions ou des composants. Si d'autres fonctions les utilisent, une boîte de dialogue les liste : **Tout supprimer** les supprime aussi. Un corps ne se supprime pas seul : supprimez les fonctions qui l'ont créé, ou ajoutez une fonction [Supprimer le corps](delete-body.md) pour les garder.

## Renommer

**Renommer** (F2 pour une fonction) modifie le nom dans le navigateur.

## Copier, Couper et Coller

- **Corps** : Copier (Ctrl+C), puis Coller (Ctrl+V) dans la pièce de travail, en corps sans paramètres, dans n'importe quelle pièce et quelles que soient les unités. Couper n'est pas proposé pour les corps.
- **Composants** : Copier, Couper (Ctrl+X) et Coller d'un assemblage à l'autre. Une copie garde la pièce, la position, le nom, les remplacements d'affichage et les contraintes. Une occurrence de réseau ou de symétrie est collée en composant libre.

## Informations

**Informations** (Ctrl+I) affiche ce qui est connu de l'objet : pour une fonction, son type, son état, ses paramètres, ses parents et ses enfants ; pour un corps, sa fonction, son volume et son aire ; pour une face ou une arête, sa fonction et son corps. Également dans l'onglet Analyse > groupe Informations, pour la sélection.

## Masquer et Déplacer vers le calque

**Masquer** (Ctrl+B) masque l'objet ; sur un objet masqué, la commande devient Afficher. **Déplacer vers le calque** le place sur un autre calque.
