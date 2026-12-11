---
title: Pattern Component and Mirror Assembly
command: [pattern-component, edit-component-pattern, mirror-assembly]
related: [add-component, pattern-feature, assembly-constraints]
---

# Répétition de composant et symétrie d'assemblage

Répétition de composant copie un composant en ligne, en grille, en cercle ou sur une répétition de fonction. Symétrie d'assemblage place des composants de l'autre côté d'un plan.

Onglet Assemblages > groupe Composant. Faites de l'assemblage affiché la pièce de travail.

![Répétition de composant linéaire](shots/componentpattern/linear-dialog.png)

## Composant à répéter

Le composant à copier. S'il fait déjà partie d'une répétition, **Répéter** copie toute la répétition.

## Définition de la répétition

**Disposition** :

- **Linéaire** : **Direction 1** (un **Vecteur**, une arête ou un élément de référence) avec **Reverse Direction 1**. **Espacement** : Nombre et pas (**Nombre**, **Distance de pas**) ou Nombre et étendue (**Nombre**, **Distance de travée**). **Utiliser la direction 2** crée une grille.
- **Circulaire** : **Vecteur de l'axe de rotation**, **Point** et **Espacement** angulaire.
- **Référence** : une copie par occurrence d'une répétition de fonction, choisie dans la liste des répétitions de fonctions.

Pour modifier, double-cliquez sur la répétition dans le dossier Répétitions de composants, ou choisissez **Modifier la répétition de composant** dans le menu d'un composant.

## Symétrie d'assemblage

- **Sélectionner les composants**.
- **Sélectionner un plan** : une face plane ou un plan de référence.
- **Règle de nommage** > **Ajouter en préfixe** : « mirror_ » par défaut.
- **Réglage de la symétrie**, pour chaque composant : **Réutiliser et repositionner** (même pièce), **Symétrie associative** (une pièce symétrique qui suit l'originale), **Symétrie non associative** (une pièce symétrique qui ne la suit pas) ou **Exclure**.
