---
title: Boss, Pocket, Pad, Slot, Groove
command: [boss, pocket, pad, slot, groove]
related: [hole, extrude, thread]
---

# Bossage, poche, plot, rainure, gorge

Ajoutez ou enlevez une forme normalisée sans esquisse : un bossage cylindrique, une poche cylindrique ou rectangulaire, un plot ou une rainure sur une face plane, une gorge dans un cylindre.

Onglet Accueil > groupe Fonction > galerie **Plus**. Nécessite un corps solide.

![Un bossage, un plot, une poche, une rainure et une gorge sur une plaque](shots/forms/form-features.png)

## Procédure

1. Choisissez Plus, puis Bossage.
2. Sélectionnez la face supérieure d'une plaque.
3. Saisissez le diamètre et la hauteur, puis OK.

## Positionnement

Bossage, poche, plot et rainure :

- **Sélectionner la face de placement** : une face plane.
- **Définir l'emplacement** : le centre. Laissé vide, c'est le centre de gravité de la face.
- **Référence horizontale** : une arête ou un axe le long duquel court la longueur.

Gorge : **Sélectionner la face de placement** prend une face cylindrique, **Définir l'emplacement** le milieu de la gorge le long de son axe.

## Cotes

| Fonction | Type | Champs |
|---|---|---|
| Bossage | | Diamètre, Hauteur, Angle de conicité |
| Poche | Cylindrique ou Rectangulaire | Diamètre (cylindrique) ou Longueur, Largeur et Rayon de coin (rectangulaire) ; Profondeur, Rayon de fond, Angle de conicité |
| Plot | Rectangulaire | Longueur, Largeur, Hauteur, Rayon de coin, Angle de conicité |
| Rainure | Rectangulaire, Bout sphérique ou Rainure en U | Largeur, Profondeur, Longueur ; Rayon de coin pour Rainure en U |
| Gorge | Rectangulaire, Bout sphérique ou Gorge en U | Diamètre de la gorge, Largeur ; Rayon de coin pour Gorge en U |

Valeurs par défaut : bossage de 20 mm de diamètre et 10 mm de haut ; rainure de 40 mm de long, 10 mm de large, 8 mm de profondeur.

Une rainure à bout sphérique doit être plus profonde que la moitié de sa largeur.
