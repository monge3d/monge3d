---
title: Assembly Constraints
command: [assembly-constraints, show-degrees-of-freedom, show-and-hide-constraints]
related: [add-component, measure]
---

# Contraintes d'assemblage

Positionne les composants les uns par rapport aux autres.

Onglet Assemblages > groupe Position du composant.

Désignez les deux objets, puis cliquez sur **Appliquer** ou **OK** : les composants se déplacent alors. Chaque contrainte est une étape d'annulation.

![Une contrainte Contact Aligner désignée sur deux faces](shots/assemblyconstraints/touch-picked.png)

## Type de contrainte

Contact Aligner (par défaut), Concentrique, Distance, Fixe, Parallélisme, Perpendicularité, Aligner/Verrouiller, Cadrer, Lier, Centre et Angle.

Fixe prend un composant, Lier deux composants ou plus. Les autres prennent deux désignations, ou une désignation et une référence. Le type d'une contrainte existante ne change pas.

![Une contrainte concentrique](shots/assemblyconstraints/concentric.png)

## Géométrie à contraindre

- **Orientation** (Contact Aligner) : Préférer le contact, Contact, Aligner ou Déduire le centre ou l'axe.
- **Sous-type** (Centre) : 1 à 2, 2 à 1 ou 2 à 2 objets. **Sous-type** (Angle) : angle 3D ou Orienter l'angle.
- Étapes de sélection : premier objet, puis second. Cliquez sur une étape pour la rendre active.
- **Référence** : plans et axes de référence de l'assemblage et de ses composants.
- **Distance** ou **Angle** : en mm ou en degrés.
- **Inverser la dernière contrainte** : retourne la dernière contrainte.
- **Parcourir la dernière contrainte** : solution suivante de la même contrainte.
- **Afficher les degrés de liberté** : flèches pour les mouvements encore libres.

## Paramètres

- **Dispositions** : Utiliser les propriétés du composant, ou Appliquer aux utilisés.
- **Associatif** : coché, la contrainte est conservée ; décoché, les composants sont positionnés une seule fois.
- **Animer le mouvement des composants** : anime le déplacement.

## Afficher les degrés de liberté

Groupe Position du composant, ou menu d'un composant : des flèches et des arcs montrent comment il peut encore se déplacer et tourner. Masquer les degrés de liberté les efface.

## Afficher et masquer les contraintes

Groupe Position du composant. **Composants ou contraintes** : désignez des composants, ou des contraintes dans le Navigateur de contraintes. Dans **Paramètres** :

- **Contraintes visibles** : Entre composants ou Reliées aux composants.
- **Modifier la visibilité des composants** : masque aussi les composants que les contraintes affichées ne tiennent pas.
- **Tout afficher** et **Tout masquer** agissent sur toutes les contraintes.

## Conseils

- Ajoutez d'abord les pièces avec [Ajouter un composant](add-component.md).
- Les contraintes sont listées dans le dossier Contraintes du Navigateur d'assemblage.
