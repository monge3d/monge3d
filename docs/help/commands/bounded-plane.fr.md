---
title: Bounded Plane, Fill Surface, N-Sided Surface and Patch Openings
command: [bounded-plane, fill-surface, n-sided-surface, patch-openings]
related: [bridge, sew, through-curve-mesh]
---

# Plan délimité, surface de remplissage, surface à N côtés et bouchage des ouvertures

Couvrez une boucle fermée d'une feuille.

Onglet Surface > groupe Surface.

![La boîte de dialogue Surface de remplissage](shots/surfacefill/fill-dialog.png)

## Plan délimité

Une feuille plane à l'intérieur d'une boucle plane de courbes ou d'arêtes. **Section plane** prend la boucle.

## Surface de remplissage

Une seule feuille sur une boucle fermée de courbes et d'arêtes.

- **Frontière** : **Sélectionner une courbe**. La **Liste** affiche chaque élément ; sélectionnez-en un pour lui donner sa propre **Continuité**.
- **Faces de contrainte** (facultatif) : **Sélectionner une face** pour les faces auxquelles le remplissage est tangent. Sur une arête de solide, sélectionnez la face à prolonger.
- **Contrôle de forme** (facultatif) : **Définir le point** par lequel passe la surface.
- **Paramètres** : **Continuité d'arête par défaut** : **G0 (position)**, **G1 (tangence)** ou **G2 (courbure)**. Une courbe qui ne repose sur aucune face de contrainte reste toujours en G0.

## Surface à N côtés

- **Type** : **Ajustée** donne une seule face ; **Triangulaire** donne une face par côté, qui se rejoignent en un point central.
- **Boucle extérieure** : les courbes ou les arêtes.
- **Faces de contrainte** (facultatif) : comme pour la surface de remplissage.
- **Contrôle de forme** : curseurs de 0 à 100, 50 par défaut (aucune modification).
- **Aplatissement du centre** (Ajustée) : abaisse ou relève le centre le long de la normale. En Triangulaire, adoucit le centre au-dessus de 50 et l'accentue en dessous.
- **Contrôle du centre** (Triangulaire) : **Position** déplace le centre selon **X**, **Y** et **Z** ; **Inclinaison** incline la normale jusqu'à 45 degrés.
- **Définir le point** (facultatif) : un point par lequel passe le centre.
- **Continuité** : G0, G1 ou G2 avec les faces des arêtes de feuille.

## Boucher les ouvertures

Remplit les trous d'un corps surfacique et y coud les pièces de surface. Un résultat fermé devient un solide.

- **Type** : Pièce de surface matelassée.
- **Feuille** : **Sélectionner un corps surfacique**.
- **Ouvertures** : **Sélectionner une arête** sur chaque trou à boucher. Sans sélection, tous les trous sont bouchés.
- **Paramètres** : **Continuité** G0, G1 ou G2.
