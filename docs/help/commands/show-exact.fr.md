---
title: Load States and Suppression
command: [show-exact, show-lightweight, assembly-load-options, suppress-component, unsuppress-component, replace-display-set]
related: [arrangements, add-component, make-work-part]
---

# États de chargement et désactivation

Les composants se chargent en **Exact** (géométrie complète) ou en **Allégé** (triangles seulement, toujours sélectionnables par face, construits en entier au besoin). Les grands assemblages s'ouvrent plus vite en allégé.

![La boîte de dialogue Options de chargement de l'assemblage](shots/loadoptions/load-options.png)

## Afficher exact et Afficher allégé

Onglet Assemblages > groupe Composant > menu Plus, ou menu contextuel d'un composant. Le Navigateur d'assemblage indique l'état de chargement de chaque composant.

## Options de chargement de l'assemblage

Onglet Fichier > **Options de chargement de l'assemblage**. Fonctionne sans pièce ouverte.

- **Versions des pièces** (programme installé seulement) : **Charger** Comme enregistré, Depuis le dossier ou Depuis les dossiers de recherche.
- **Portée** : **Charger** Tous les composants ou Structure seulement (l'arbre sans les pièces). **Charger en tant que** : Automatique, Chargement complet, Chargement partiel ou Chargement minimal - allégé.
- **Comportement du chargement** : **Annuler le chargement en cas d'échec** arrête le chargement quand une pièce manque.
- **Options de chargement enregistrées** : **Enregistrer par défaut**, **Restaurer par défaut**, **Enregistrer dans un fichier** et **Charger depuis un fichier**.

## Désactiver le composant et Réactiver le composant

Groupe Composant > menu Plus. Un composant désactivé est laissé de côté et n'est pas dessiné, mais il reste dans le Navigateur d'assemblage.

## Remplacer l'ensemble d'affichage

Menu contextuel d'un composant : Modèle, Pièce entière, Vide, ou un ensemble de la pièce. Voir [Dispositions et ensembles d'affichage](arrangements.md).
