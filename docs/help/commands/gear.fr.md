---
title: Gear
command: gear
related: [circle, polygon, quick-dimension]
---

# Engrenage

Dessine une roue dentée droite, une couronne à denture intérieure ou une crémaillère en un seul contour fermé, prêt à extruder. Le profil suit l'ISO 21771 avec la crémaillère de référence ISO 53 profil A.

Ruban Esquisse > groupe Courbe.

![La boîte de dialogue Engrenage](shots/sketchgear/gear-dialog.png)

## Procédure

1. Choisissez Engrenage, cliquez le point central.
2. Réglez Module à 2 et Nombre de dents à 20, cliquez sur OK.
3. Terminez l'esquisse et extrudez le profil.

## Type

**Type** : Externe, Interne ou Crémaillère. Crémaillère n'est pas proposé avec Engrener avec.

Au moins 3 dents pour une roue externe, 6 pour une couronne interne.

## Point central

**Point central** : cliquez dans l'esquisse ou sélectionnez un point. **Rotation** : la direction du milieu de la première dent, ou de la ligne primitive d'une crémaillère.

## Engrener avec

Facultatif. Sélectionnez un engrenage de l'esquisse. Le nouvel engrenage reprend son module et son angle de pression et se place en prise à l'entraxe de fonctionnement, dans la direction de l'**Angle**. **Module**, **Angle de pression** et **Rotation** sont alors masqués. Il n'est placé qu'une fois : les modifications ultérieures du premier engrenage ne le déplacent pas.

## Dents

- **Module** (mm), ou **Pas diamétral** (1/in) dans une pièce en pouces.
- **Nombre de dents**.
- **Angle de pression** : 20, 14,5 ou 25 degrés.
- **Déport de profil**. Pas pour une crémaillère.
- **Jeu entre dents** : amincit chaque dent sur le cercle primitif de référence.

## Proportions des dents

**Saillie de dent**, **Creux de dent** et **Congé de pied**, en multiples du module. Par défaut : 1, 1,25 et 0,38. Un congé de pied trop grand pour la tête de la crémaillère est refusé.

## Alésage

Roue externe. **Diamètre d'alésage** : un trou rond, 0 (par défaut) pour aucun. Doit être inférieur au diamètre de pied.

## Jante

Couronne interne. **Diamètre de jante** : le cercle extérieur. 0 (par défaut) donne le diamètre de pied plus deux fois la hauteur de dent. Doit être supérieur au diamètre de pied.

## Modification

Double-cliquez sur une courbe de l'engrenage pour modifier ses valeurs. La cote du diamètre de référence modifie le module. Supprimer une courbe supprime l'engrenage. Ses courbes ne prennent pas de cotes propres.
