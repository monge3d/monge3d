---
title: Global Shaping
command: [global-shaping]
related: [swept, offset-surface]
---

# Mise en forme globale

Transporte un corps entier d'une courbe de base sur une courbe de contrôle : cintre une barre sur un arc, la décale sur une courbe en S, l'étire, la comprime ou la vrille.

Onglet Surface > groupe Édition de surface.

Chaque point garde sa position le long de la courbe de base et sa distance à celle-ci. Les faces, les arêtes et les noms sont conservés, les fonctions suivantes les retrouvent donc. Chaque face devient une surface de forme libre.

- **Type** : **Par courbe**.
- **Feuille à déformer** : le corps. Laissez vide quand la pièce n'en a qu'un.
- **Courbe de base** : la courbe le long de laquelle s'étend le corps, en général son axe. Une seule chaîne.
- **Courbe de contrôle** : la courbe sur laquelle il est transporté.
- **Emplacement** : **% de longueur d'arc** sur la courbe de contrôle où commence la base, de 0 (son début) à moins de 100.
- **Définition de l'angle de torsion** : en degrés le long de la base. **Type de loi** : **Constant** (0 par défaut), **Linéaire** ou **Cubique** d'un **Début** à une **Fin**, **Par équation** ou **Par courbe de loi**.
- **Conserver la longueur de base** : activé (par défaut), le corps garde sa longueur. Désactivé, il s'étire sur le reste de la courbe de contrôle.
- **Conserver la feuille d'entrée** : crée un nouveau corps et conserve l'entrée.
- **Type de corps** : **Comme l'entrée**, **Volumique** (doit être fermé) ou **Feuille**.
- **Tolérance de distance** : 0,01 mm par défaut.

Une courbe qui se courbe plus serré que la largeur du corps est refusée.

## Usage

Montrer une pièce dans un état déformé : encombrement, interférence, images. Aucun calcul mécanique n'est fait. Les trous et cylindres du résultat ne sont plus reconnus comme tels.

## Aperçu

**Aperçu** affiche le résultat. **Afficher le résultat** l'applique sans fermer la boîte de dialogue.
