---
title: Dimensions
command: [quick-dimension, linear-dimension, radial-dimension, angular-dimension, ordinate-dimension, chamfer-dimension, thickness-dimension, arc-length-dimension, rapid-dimension]
related: [sketch, geometric-constraints, base-view]
---

# Cotes

Donnez une dimension à la géométrie.

- **Dans une esquisse**, une cote pilote les courbes. Ruban Esquisse > groupe Contraintes. Cote rapide `D`.
- **Dans une mise en plan**, une cote mesure une vue et suit la pièce. Elle ne pilote rien. Onglet Accueil > groupe Cote.

**Cote rapide** déduit le type de cote de ce que vous sélectionnez. Il existe aussi **Cote linéaire**, **Cote radiale** et **Cote angulaire**. Les mises en plan ajoutent Cote en ordonnées, Cote de chanfrein, Cote d'épaisseur et Cote de longueur d'arc dans le menu Plus de cotes.

![Une cote en cours de placement dans une esquisse](shots/modeling/placing-a-dimension.png)

## Procédure

1. Dans une esquisse, choisissez Cote rapide et cliquez sur une ligne.
2. Cliquez pour placer le texte, saisissez la valeur et appuyez sur Entrée.
3. Lorsque l'esquisse est entièrement contrainte, les courbes passent en vert foncé.

Dans une mise en plan, choisissez Cote rapide, cliquez sur une arête d'une vue, puis cliquez pour placer le texte.

## Références

Sélectionnez les objets à mesurer. Dans une mise en plan : **Sélectionner le premier objet** et **Sélectionner le second objet**, chacun une extrémité, un centre ou une courbe entière. Chanfrein, épaisseur et longueur d'arc ne prennent que des courbes entières : la cote de chanfrein prend **Sélectionner le chanfrein** et, en option, **Sélectionner la ligne de référence** ; la cote de longueur d'arc prend un arc. La cote en ordonnées prend **Origine et points** : une origine, puis les points. Un jeu de cotes prend jusqu'à 64 points.

## Mesure

**Méthode** :

| Commande | Méthodes |
|---|---|
| Cote rapide | Déduit, Horizontale, Verticale, Point à point, Perpendicularité, Cylindrique (mise en plan seulement), Angulaire, Radiale, Diamétrale |
| Linéaire | Déduit (esquisse seulement), Horizontale, Verticale, Point à point, Perpendicularité, Cylindrique (mise en plan seulement) |
| Radiale | Déduit (esquisse seulement), Radiale, Diamétrale |
| Angulaire | Angulaire |
| En ordonnées | Horizontale, Verticale |

## Pilotante

Esquisse seulement. **Référence** affiche la valeur sans piloter l'esquisse.

## Jeu de cotes

Mise en plan, Cote linéaire seulement. **Méthode** : Aucun, Chaîne (chaque cote part de la fin de la précédente) ou Ligne de base (toutes depuis le premier point). Références devient alors **Points**, et **Méthode** dans Mesure ne propose plus que Horizontale ou Verticale.

## Origine

Mise en plan seulement. **Définir l'emplacement** : cliquez pour placer le texte.

## Paramètres

Esquisse seulement. **Étiquette de cote** : Expression, Nom ou Valeur.

## Conseils

- Utilisez Cote linéaire avec un jeu Chaîne pour une rangée de trous.
