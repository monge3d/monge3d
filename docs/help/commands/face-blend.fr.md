---
title: Face Blend
command: face-blend
related: [edge-blend, chamfer]
---

# Arrondi de face

Fait rouler une bille entre deux ensembles de faces, qui n'ont pas besoin de partager une arête, et crée la face arrondie.

Onglet Accueil > groupe Fonction > galerie **Plus**.

![La boîte de dialogue Arrondi de face](shots/faceblend/face-blend-dialog.png)

## Procédure

1. Choisissez Plus, puis Arrondi de face.
2. Sélectionnez la première face, puis la seconde.
3. Tapez un rayon, vérifiez l'aperçu, puis cliquez sur OK.

## Type

Deux faces.

## Faces

Sélectionnez le premier ensemble de faces, puis le second. Chacun a un **Inverser la direction** qui place la bille de l'autre côté.

## Section transversale

L'orientation est Bille roulante. **Forme** :

- **Circulaire** : un **Rayon** constant (5 mm par défaut).
- **Symétrique tangent** : une conique. **Méthode conique** : Frontière et centre, Frontière et rho ou Centre et rho, avec le **Rayon de limite**, le **Rayon central** et le **Rho** correspondants.
- **Asymétrique tangent** : une conique définie par **Décalage 1** depuis le premier ensemble, **Décalage 2** depuis le second, et **Rho**.
- **Symétrique en courbure** : rejoint les deux faces en respectant leur courbure, d'après un **Rayon de limite** et une **Profondeur**, entre 0 et 1 (0,5 par défaut).
- **Asymétrique en courbure** : de même, d'après **Décalage 1**, **Décalage 2** et une **Profondeur**.

Pour Frontière et rho et pour Asymétrique tangent, la **Méthode de rho** est Constant ou Variable. Variable demande un **Type de loi** : Linéaire ou Cubique d'une valeur de début à une valeur de fin, Par équation, Par courbe de loi ou Multi-transition. La loi part de l'extrémité de plus petit X, et le résultat doit être d'un seul tenant.

Rho reste strictement entre 0 et 1. 0,5 donne une parabole.

## Ajuster

**Ajuster les faces d'entrée aux faces d'arrondi et coudre** (coché par défaut) coupe les faces là où la bille les touche et les réunit en un seul corps. Décoché, le résultat est une feuille séparée.
