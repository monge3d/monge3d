---
title: Materials
command: [assign-materials, manage-materials, visual-material]
related: [measure-body, new-study, lights]
---

# Matériaux

Un matériau donne à un corps sa masse volumique, pour la masse, et ses propriétés pour la simulation. Un matériau visuel ne règle que son aspect dans Studio.

Onglet Outils > groupe Matériaux. Matériau visuel : onglet Rendu.

![Affecter les matériaux avec la liste de la bibliothèque](shots/materials/assign-library.png)

## Affecter les matériaux

- **Type** : Sélectionner des corps, Corps sans matériau affecté, Tous les corps de la pièce de travail ou Matériau par défaut de la pièce.
- **Liste des matériaux** : Matériaux de la bibliothèque ou Matériaux locaux, avec **Catégorie** et **Rechercher**.
- **Matériaux** : cliquez sur un matériau ; OK l'affecte.
- **Retirer le matériau** enlève le matériau des corps listés.

## Gérer les matériaux

**Créer un matériau** crée un matériau local. **Modifier**, **Copier**, **Supprimer** et **Inspecter** agissent sur le matériau sélectionné. Les matériaux de la bibliothèque ne peuvent qu'être inspectés. Supprimer un matériau utilisé demande confirmation ; ses corps reprennent le matériau par défaut de la pièce, ou aucun.

La boîte de dialogue Matériau isotrope :

- **Nom**, **Catégorie** et **Couleur**.
- **Propriétés** : Masse volumique (RHO), Module d'Young (E), Coefficient de Poisson (NU), Limite d'élasticité, Résistance à la traction, Dilatation thermique (A), Conductivité thermique (K).

## Matériau visuel

- **Filtre de type** : Composant (dans un assemblage), Corps volumique ou Face.
- **Palette de matériaux** : Matériaux du système ou Matériaux de la pièce.
- **Paramètres** : **Nom**, **Couleur**, **Rugosité**, **Poids métallique**, **Transparence**, **Indice de réfraction** (de 1 à 3, affiché quand la transparence dépasse 0), **Poids du vernis** et **Texture**.
