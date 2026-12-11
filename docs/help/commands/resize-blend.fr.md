---
title: Resize Blend, Resize Hole
command: [resize-blend, resize-hole]
related: [edge-blend, hole, delete-face]
---

# Redimensionner l'arrondi, Redimensionner le trou

Modifiez le rayon de faces arrondies, ou les dimensions et la forme d'un trou. Fonctionne sur des corps importés sans fonctions.

Onglet Accueil > groupe Modélisation directe. Face, Recherche de faces et Taille concernent les arrondis ; Face du trou, Forme et Cotes concernent les trous.

![Redimensionner l'arrondi sur une arête arrondie](shots/synchronous/resize-blend.png)

## Procédure

1. Choisissez Redimensionner l'arrondi.
2. Sélectionnez une face arrondie. Rayon affiche son rayon.
3. Saisissez le nouveau rayon, puis OK.

## Face

**Sélectionner une face** : les faces arrondies. **Rayon** prend la valeur mesurée sur la première face. Faites glisser la poignée pour la modifier.

## Recherche de faces

**Trouver le clone** (désactivé par défaut) ajoute les arrondis semblables, listés dans **Trouvés**. **Correspondance exacte** : même type, même taille et même aire. **Correspondance approchée** : même rayon seulement.

## Taille

**Rayon** : 5 mm tant qu'aucune face n'est sélectionnée.

## Face du trou

**Sélectionner une face** : une face du trou. Les faces de même axe, lamage et fraisage compris, sont prises avec elle.

## Forme

**Forme** : Tel que reconnu, Simple, Lamé ou Fraisé.

## Cotes

**Diamètre**, **Profondeur**, **Diamètre du lamage**, **Profondeur du lamage**, **Diamètre du fraisage** et **Angle du fraisage**, selon la forme. Laissez une dimension à 0 pour la conserver.
