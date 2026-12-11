---
title: Constraints
command: [fixed, fixed-constraint, pinned-constraint, symmetric-constraint, symmetric, user-defined-constraint, user-defined, pinned, enforced-displacement-constraint, enforced-displacement, simply-supported, simply-supported-constraint]
related: [force, new-study, solve]
---

# Contraintes

Tiennent des faces de la pièce. Une étude sans contrainte ne se résout pas.

Application Simulation, onglet Accueil > groupe Chargements et conditions.

![Une face encastrée et une force sur un bloc](shots/simulation/constraint-and-force.png)

## Procédure

1. Choisissez Encastrement.
2. Sélectionnez la face boulonnée et appuyez sur OK.
3. La contrainte apparaît sous Contraintes dans le navigateur, dessinée par de petits triangles hachurés.

## Objets du modèle

**Sélectionner une face** : les faces sur lesquelles agit la contrainte. Encastrement, Contrainte définie par l'utilisateur et Contrainte de déplacement imposé prennent **Sélectionner un objet** : des faces ou des corps.

## Encastrement

Les trois déplacements sont nuls.

## Contrainte épinglée

Sélectionnez des faces cylindriques. Elles sont tenues radialement et le long de l'axe, et libres en rotation.

## Contrainte de symétrie

Sélectionnez des faces planes situées sur un plan de symétrie. Chacune est tenue selon sa normale et libre dans son plan : vous pouvez ainsi calculer la moitié ou le quart d'une pièce symétrique.

## Contrainte d'appui simple

Sélectionnez les faces qui reposent sur un appui. Chaque point est tenu selon la normale de sa face et libre de glisser sur elle.

## Degrés de liberté

Contrainte définie par l'utilisateur. Réglez **DOF1 (X)**, **DOF2 (Y)** et **DOF3 (Z)** sur Fixe (par défaut), Libre ou Déplacement, donné dans **X Displacement**, **Y Displacement** ou **Z Displacement**. Tenez-en au moins un.

## Déplacement

Contrainte de déplacement imposé.

- **Type** : Amplitude et direction, Normale ou Composants.
- Amplitude et direction : **Amplitude** (1 mm par défaut), **Définir le vecteur** (ZC par défaut) et **Inverser la direction**.
- Normale : **Amplitude** selon la normale à la face.
- Composants : Libre ou Déplacement pour chaque axe (Z Displacement à 1 mm par défaut). Donnez-en au moins un.

## Conseils

- Double-cliquez sur une contrainte dans le navigateur pour la modifier.
- Deux contraintes qui tiennent le même nœud différemment sont refusées. De même pour un corps laissé libre de bouger en bloc.
