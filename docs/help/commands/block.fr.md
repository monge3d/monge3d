---
title: Block, Cylinder, Cone, Sphere
command: [block, cylinder, cone, sphere]
related: [extrude, unite, datum-plane]
---

# Bloc, Cylindre, Cône, Sphère

Créez un parallélépipède, un rond, un cône ou une boule en une étape, sans esquisse.

Onglet Accueil > groupe Fonction.

![La boîte de dialogue Bloc](shots/primitives/block-dialog.png)

## Procédure

1. Choisissez Bloc.
2. Laissez l'origine vide et saisissez 60, 40 et 20.
3. Cliquez sur OK.

## Bloc

| Type | Vous donnez |
|---|---|
| Origine et longueurs d'arêtes | Une origine, puis Longueur (XC), Largeur (YC) et Hauteur (ZC). |
| Deux points et hauteur | Une origine, un Point depuis l'origine pour le coin opposé de la base, et Hauteur (ZC). |
| Deux points diagonaux | Une origine et un Point depuis l'origine pour le coin opposé. |

Les longueurs valent 100 mm par défaut. Sans origine, le bloc part de l'origine du WCS.

## Cylindre

Type : Axe, diamètre et hauteur. **Axe** : un vecteur (ZC par défaut), Inverser la direction et le point centre de la base. **Diamètre** 50 mm et **Hauteur** 100 mm par défaut.

## Cône

**Axe** comme pour Cylindre. **Type** fixe les cotes demandées :

- **Diamètres et hauteur** : Diamètre de base, Diamètre supérieur, Hauteur.
- **Diamètres et demi-angle** : Diamètre de base, Diamètre supérieur, Demi-angle.
- **Diamètre de base, hauteur et demi-angle**.
- **Diamètre supérieur, hauteur et demi-angle**.

Par défaut : Diamètre de base 50 mm, Diamètre supérieur 0, Hauteur 25 mm, Demi-angle 45 degrés. Un Diamètre supérieur de 0 donne un cône pointu.

## Sphère

Type : Point central et diamètre. **Point central** et **Diamètre** (100 mm par défaut).

## Booléen

**Booléen** : Aucun, Unir, Soustraire ou Intersecter. **Sélectionner un corps** choisit la cible. Une pièce sans solide n'offre que Aucun.
