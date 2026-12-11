---
title: Swept, Sweep along Guide and Tube
command: [swept, sweep-along-guide, tube]
related: [helix, through-curves, extrude]
---

# Balayé, Balayage le long d'un guide et Tube

Déplacez une section le long d'un trajet.

**Balayé** : onglet Surface > groupe Surface. **Balayage le long d'un guide** et **Tube** : onglet Accueil > groupe Fonction > menu Plus.

![La boîte de dialogue Balayé](shots/surfacesections/swept-dialog.png)

## Balayé

Déplace des sections le long d'au plus trois guides.

- **Coupes** : les courbes de section.
- **Guides (3 maximum)** : **Sélectionner la courbe (guide 1)**, puis les guides 2 et 3, facultatifs. Un deuxième guide oriente et met à l'échelle ; un troisième cisaille.
- **Épine** (facultative, avec deux guides ou plus) : une courbe à laquelle les plans de section restent perpendiculaires.
- **Options de coupe** (une seule section) : **Emplacement de la section** vaut **N'importe où le long des guides** ou **Extrémités des guides**.
- **Méthode d'orientation** (un guide) : **Fixe**, **Normales de face**, **Direction du vecteur**, **Une autre courbe**, **Un point**, **Loi angulaire** (**Type de loi** Constant ou Linéaire) ou **Direction imposée**.
- **Méthode de mise à l'échelle** (un guide) : **Constant** (**Facteur d'échelle**), **Fonction de raccordement** (**Linéaire** ou **Cubique**, de **Début** à **Fin**), **Une autre courbe**, **Un point**, **Loi d'aire** ou **Loi de périmètre**. Deux guides : **Uniforme** ou **Latéral**.
- **Booléen** : Aucun, Unir, Soustraire ou Intersecter.
- **Paramètres** : **Type de corps** Volumique ou Feuille.

## Balayage le long d'un guide

Balaie une section le long d'une chaîne de courbes, en gardant sa position par rapport au début du guide.

- **Coupe** : une esquisse ou des courbes.
- **Guide** : **Sélectionner une courbe**.
- **Décalages** : **Premier décalage** et **Second décalage** font une paroi à partir d'une section d'esquisse. Ils doivent différer ; les deux à 0 balaient la section elle-même.
- **Booléen** : Aucun, Unir, Soustraire ou Intersecter.

## Tube

Balaie un cercle le long d'un trajet lisse.

- **Trajet** : **Sélectionner une courbe**, une seule chaîne lisse.
- **Section transversale** : **Diamètre extérieur** (10 mm) et **Diamètre intérieur** (0, plein). Le diamètre intérieur doit être inférieur au diamètre extérieur.
- **Booléen** : Aucun, Unir, Soustraire ou Intersecter.
