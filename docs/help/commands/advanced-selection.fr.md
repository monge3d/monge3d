---
title: Advanced Selection
command: [advanced-selection]
related: [show-and-hide, undo]
---

# Sélection avancée

Trouve des objets par type, nom, attribut, couleur, calque, matériau ou taille.

Barre de bordure supérieure > groupe Accès rapide.

![Faces trouvées par type](shots/advancedselection/class-selection-faces.png)

## Type

**Type d'objet** : Composant (dans un assemblage), Corps volumique, Face, Arête, Fonction, Esquisse, Références, Point ou Courbe.

## Portée

Affichée dans un assemblage. **Rechercher dans** : Assemblage entier, Dans la pièce de travail, ou Sous-assemblage choisi avec **Utiliser la sélection**. **Profondeur** limite les niveaux ; **Tous les niveaux** les parcourt tous.

## Critères

**Combiner** : Tous les critères (et) ou Un des critères (ou). **Ajouter un critère** ajoute un test :

- Nom : Contient, Commence par, Exactement, Caractères génériques (* ?) ou Expression régulière. **Aa** respecte la casse.
- Attribut : Existe, ou comparé à une valeur (=, ≠, Contient, <, ≤, >, ≥).
- Couleur : Égale, Proche ou Similaire.
- Calque ou liste de calques, par exemple 1, 5-10.
- Matériau, État, Rayon de et à (mm).
- Type de face : Plane, Cylindrique, Conique, Sphérique, Torique, Autre.
- Type d'arête : Linéaire, Circulaire, Autre.

## Trouvés

Compte et liste les objets trouvés. Les boutons du bas agissent sur eux : **Sélectionner** ne sélectionne qu'eux, **Ajouter** les ajoute à la sélection, **Retirer** les désélectionne, **Inverser** inverse leur sélection.

## Autres méthodes de sélection

- **Chaîne** : Courbes tangentes ou Courbes connectées, puis **Sélectionner la chaîne**.
- **Composants** : **Remonter d'un niveau** sélectionne l'assemblage au-dessus.

## Ensembles de sélection

**Enregistrer la sélection** range la sélection sous un **Nom**. Choisissez un ensemble dans la liste, puis **Sélectionner**, **Ajouter**, **Retirer**, **Renommer** ou **Supprimer**. Double-cliquez sur un ensemble pour le sélectionner.

## Requêtes enregistrées

**Charger** choisit une requête enregistrée. Saisissez un **Nom**, puis **Enregistrer** ou **Supprimer**.
