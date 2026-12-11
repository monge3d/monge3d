---
title: Bend, Jog, Unbend, Rebend and Hem Flange
command: [bend, jog, unbend, rebend, hem-flange]
related: [tab, flat-pattern, closed-corner]
---

# Pli, Décrochement, Déplier, Replier et Bord tombé

Pliez une pièce de tôlerie, ou dépliez-la le temps d'une opération.

Onglet Tôlerie > groupe Pli, avec l'application Tôlerie active.

![La boîte de dialogue Pli sur une ligne d'esquisse](shots/sheetmetal-bend/sheetmetal-bend-dialog.png)

## Pli

Plie la tôle le long d'une ligne d'esquisse tracée sur une face plane.

- **Ligne de pli** : la ligne d'esquisse.
- **Cible** : la face plane, ou aucune pour la face qui porte la ligne.
- **Propriétés du pli** : **Angle** (90 degrés par défaut, moins de 180), **Inverser la direction**, **Inverser le côté** (le côté qui pivote), **Retrait** (Profil de ligne de moule extérieure, Profil de ligne médiane du pli, Profil de ligne de moule intérieure, Matière à l'intérieur ou Matière à l'extérieur), **Prolonger la section** (prolonge la ligne jusqu'aux arêtes de la face).
- **Paramètres de pli** et **Dégagement de pli** : comme pour [Tombé](tab.md#flange).

## Décrochement

Deux plis rapprochés le long d'une ligne d'esquisse : une marche ou un Z.

- **Ligne de décrochement** et **Cible** : comme pour Pli.
- **Propriétés du décrochement** : **Hauteur** (10 mm par défaut), **Inverser la direction**, **Inverser le côté**, **Angle**, **Référence de hauteur** (Extérieur ou Intérieur), **Retrait** (Matière à l'intérieur, Matière à l'extérieur ou Pli à l'extérieur), **Prolonger la section**.

## Déplier et Replier

Déplier met des plis à plat pour découper à travers. Replier les replie avec les découpes.

- Déplier : **Face fixe**, une face plane qui reste en place (aucune garde le côté d'origine de chaque pli). **Pli** : une face courbe de chaque pli.
- Replier : **Déplier** désigne le dépliage à replier, **Dernier dépliage** par défaut.

## Bord tombé

Rabat une arête sur la tôle.

- **Type** : Ouvert.
- **Arête à ourler** : une arête droite, du côté vers lequel le bord se rabat.
- **Retrait** : Matière à l'intérieur, Matière à l'extérieur ou Pli à l'extérieur.
- **Paramètres de pli** : **Rayon de pli**, **Longueur du tombé** (10 mm par défaut), **Facteur neutre**.
