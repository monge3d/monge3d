---
title: Tab, Flange and Contour Flange
command: [tab, flange, contour-flange, sheet-metal, sheet-metal-preferences]
related: [bend, closed-corner, flat-pattern]
---

# Patte, Tombé et Tombé de contour

Construisez une pièce de tôlerie : une plaque d'épaisseur constante, pliée le long de ses arêtes.

Onglet Tôlerie, après **Application > Tôlerie**.

![La boîte de dialogue Tombé sur l'arête d'une patte de base](shots/sheetmetal/sheetmetal-flange-dialog.png)

## Procédure

1. Choisissez **Application > Tôlerie**.
2. Esquissez un rectangle et choisissez **Patte**, puis OK : une plaque de 1 mm.
3. Choisissez **Tombé**, sélectionnez une arête supérieure, puis OK.

## Préférences de tôlerie

Onglet Fichier. **Paramètres globaux** : **Épaisseur de matière**, **Rayon de pli**, **Profondeur de dégagement**, **Largeur de dégagement** et **Facteur neutre**. Pièces neuves : épaisseur 1 mm, rayon de pli 1 mm, facteur neutre 0,33. Changer une valeur reconstruit toutes les fonctions qui l'utilisent.

Dans une boîte de dialogue, ces valeurs portent la mention « (Sheet Metal Preferences) ». Cochez **Utiliser une valeur locale** pour en remplacer une dans cette fonction.

## Patte

Crée une plaque plane à partir d'une esquisse fermée.

- **Type** : **Base** (toujours la première plaque) ou **Secondaire** (ajoutée sur une face).
- **Coupe** : l'esquisse fermée.
- **Épaisseur** : Base seulement. **Inverser la direction** change de côté.

## Tombé

Relève une paroi pliée à partir d'une arête droite.

- **Arête** : sélectionnez-la du côté vers lequel plier.
- **Largeur** : **Option de largeur** **Complet**, **Au centre**, **À l'extrémité**, **Depuis l'extrémité** ou **Depuis les deux extrémités**. **Autre extrémité** mesure depuis l'autre extrémité.
- **Propriétés du tombé** : **Longueur** (25 mm), **Angle** (90 degrés), **Référence de longueur** (Intérieur, Extérieur ou Âme), **Retrait** (Matière à l'intérieur, Matière à l'extérieur ou Pli à l'extérieur), **Décalage**, **Inverser le décalage**.
- **Paramètres de pli** : **Rayon de pli** et **Facteur neutre**.
- **Dégagement de pli** : **Dégagement** Carré, Arrondi ou Aucun, avec Profondeur, Largeur et **Prolonger le dégagement**.

## Tombé de contour

Balaie un profil d'esquisse ouvert en tôle pliée, par exemple un profilé en U ou une équerre.

- **Type** : Base, ou Secondaire sur une arête.
- **Coupe** : l'esquisse ouverte.
- **Arête** : Secondaire seulement. Laissez vide pour la trouver d'après le profil.
- **Épaisseur** : Base seulement, avec Inverser la direction.
- **Largeur** : Base seulement. **Option de largeur** Fini ou Symétrique, **Largeur** (50 mm), **Inverser la largeur**. En Secondaire, la largeur va Jusqu'à l'extrémité.
- **Paramètres de pli**, et **Dégagement de pli** en Secondaire, comme pour Tombé.
