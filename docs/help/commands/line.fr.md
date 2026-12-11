---
title: Line and Profile
command: [line, profile]
related: [sketch, rectangle, quick-dimension, geometric-constraints]
---

# Ligne et profil

**Ligne** trace un segment. **Profil** trace une chaîne de lignes et d'arcs, chacun partant de la fin du précédent.

Ruban Esquisse > groupe Courbe. Touches `L` (Ligne) et `Z` (Profil). Échap termine.

![Une ligne saisie par sa longueur et son angle](shots/sketching/on-screen-input-length-and-angle.png)

## Procédure

1. Choisissez Ligne et cliquez le premier point.
2. Cliquez le second point. Deux points confondus sont refusés.
3. Appuyez sur Échap pour terminer la commande.

## Mode de saisie

- **Mode de coordonnées** : saisissez X et Y.
- **Mode paramètre** : après le premier point, saisissez une longueur et un angle.

Ou cliquez. Les points s'accrochent, et les relations trouvées s'affichent pendant le déplacement. Deux points confondus sont refusés.

## Type d'objet

Profil seulement : **Ligne** ou **Arc** pour le segment suivant.

## Ligne dans l'onglet Courbe

Onglet Courbe > groupe Courbe : une ligne hors de toute esquisse.

## Point de départ

**Définir le point de départ**.

## Point d'extrémité ou direction

**Option de fin** :

- Point : **Définir le point final**.
- Le long du vecteur : **Définir le vecteur**, avec **Inverser la direction**.
- Tangence : **Sélectionner un objet**, l'arc ou le cercle. **Autre solution** prend l'autre tangente.
- À un angle : **Sélectionner un objet**, la ligne de référence, et **Angle** (45 degrés par défaut). **Plan support** fixe le plan de l'angle.
- Normale : **Sélectionner un objet**, la face ou le plan.

## Limites

**Limite de début** et **Limite de fin** : En un point ou Valeur, avec une **Distance**. Avec Le long du vecteur, À un angle ou Normale, la fin est une Valeur, 50 mm par défaut.

## Aperçu

**Aperçu** affiche le résultat.

## Conseils

- Donnez une dimension avec [Cote rapide](quick-dimension.md).
