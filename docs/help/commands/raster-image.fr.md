---
title: Raster Image
command: [raster-image]
related: [sketch, datum-plane]
---

# Image matricielle

Place une image (PNG, JPEG, WebP, GIF ou BMP) sur un plan, une face plane ou un plan de référence, pour esquisser par-dessus.

Onglet Outils > groupe Utilitaires.

L'image est enregistrée dans la pièce et suit son plan. Elle est dessinée sous le modèle, ne peut être ni sélectionnée ni accrochée, et n'est pas exportée.

![Une image placée sur un plan](shots/rasterimage/image-placed.png)

## Objet cible

Le plan, la face ou le plan de référence sur lequel placer l'image.

## Définition de l'image

**Parcourir** pour choisir un fichier, ou prenez l'une des **Images de la pièce**.

## Orientation

- **Point de base** : le point de l'image qui est placé. Centre par défaut.
- **Point d'insertion** : Origine du repère ou Défini par l'utilisateur.
- **Direction de référence** : Horizontale ou Verticale, avec une **Rotation** autour du point de base.

## Taille

**Méthode de mise à l'échelle** :

- Défini par l'utilisateur, par défaut : **Largeur** et **Hauteur**, 100 mm, avec **Verrouiller les proportions** activé.
- Taille de l'image : un millimètre par pixel.
- **Mise à l'échelle par référence** : taille réelle à partir de deux points de l'image séparés par une distance connue. Le point d'image 1 vient sur le point de modèle 1, et l'image est mise à l'échelle, en gardant ses proportions, pour que le point d'image 2 tombe à la distance du point de modèle 2.

Les points d'image sont en pixels depuis le coin supérieur gauche. En modification, cliquez-les sur l'image avec **Définir le point d'image 1** et **Définir le point d'image 2**. Les points de modèle se saisissent en millimètres sur le plan, ou se sélectionnent sur la pièce avec **Définir le point de modèle 1** et **Définir le point de modèle 2**.

Pour décalquer un scan à taille réelle :

1. Placez-le en Taille de l'image.
2. Modifiez-le et choisissez Mise à l'échelle par référence.
3. Cliquez les deux extrémités d'une cote connue sur l'image.
4. Saisissez le point de modèle 1 à 0, 0 et le point de modèle 2 à la longueur de la cote selon X.

## Paramètres de l'image

- **Mode de couleur** : RVB, Niveaux de gris ou Monochrome.
- **Transparence** : Aucun, D'après l'image (par défaut), ou Couleur de pixel (Blanc ou Noir) avec une **Tolérance**, 10 par défaut.
- **Translucidité globale** : de 0 à 100, 0 par défaut.
