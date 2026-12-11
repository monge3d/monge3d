---
title: Pattern Face
command: pattern-face
related: [pattern-feature, mirror-geometry, move-face]
---

# Répétition de face

Copie une poche, un trou ou un bossage, donné par ses faces, à d'autres emplacements du même corps. Fonctionne sur les corps importés.

Onglet Accueil > groupe Modélisation directe. Nécessite un corps solide.

![La boîte de dialogue Répétition de face](shots/synchronous/pattern-face-dialog.png)

## Procédure

1. Choisissez Répétition de face.
2. Sélectionnez toutes les faces d'un trou : sa paroi et, pour un trou borgne, son fond.
3. Choisissez Linéaire, sélectionnez une arête pour Direction 1, tapez un nombre de 4 et un pas de 20, puis cliquez sur OK.

## Face

**Sélectionner une face** : toutes les faces de la poche, du trou ou du bossage. Un ensemble incomplet est refusé.

## Définition de la répétition

**Disposition** : Linéaire, Circulaire, Général ou Le long de, comme dans [Répétition de fonction](pattern-feature.md).

- **Linéaire** : Direction 1 avec Espacement (Nombre 2, Distance de pas 10 mm par défaut) et Symétrique. Direction 2 est désactivée par défaut.
- **Circulaire** : Axe de rotation et Direction angulaire.
- **Général** : un point De et des points Vers.
- **Le long de** : un Trajet, sa Méthode de trajectoire et l'espacement.

Une copie qui ne trouve pas sa place sur le corps est refusée avec son numéro.

## Aperçu

**Aperçu** affiche le résultat. **Afficher le résultat** l'applique sans fermer la boîte de dialogue.
