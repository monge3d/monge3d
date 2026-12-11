---
title: Measure Body
command: measure-body
related: [measure, add-component]
---

# Mesurer le corps

Donne le volume, l'aire, la masse, le centre de masse et les moments d'un ou plusieurs corps.

Onglet Analyse > groupe Mesurer, à côté de [Mesurer](measure.md).

![Mesurer le corps sur deux corps](shots/measuremethods/measure-body-two.png)

## Corps

**Sélectionner un corps** : la liste montre les corps pris.

- Cliquez un corps pour l'ajouter. Cliquez-le de nouveau, ou Maj+clic, pour le retirer.
- Tracez un rectangle pour ajouter les corps qu'il contient. Maj pour retirer.
- Cliquez dans le vide pour vider la liste.
- Les corps des composants comptent aussi. Un corps pris deux fois compte une fois.

## Matériau

La masse volumique vient du matériau. Sans matériau, affectez-en un dans l'onglet Outils > Affecter les matériaux ; d'ici là, une masse volumique par défaut de 7830,64 kg/m³ est appliquée et les résultats l'indiquent.

## Paramètres

- **Associatif** : les valeurs suivent le modèle.
- **Figer à l'horodatage courant** : avec Associatif, pour les corps de la pièce seulement.
- **Afficher l'annotation**.

## Résultats

- **Corps** : le nombre de corps mesurés, pour plusieurs corps.
- **Volume**, **Aire de surface** et **Masse**.
- **Matériau** et **Masse volumique**, pour un seul corps.
- **Centroïde (absolu)**, et **Centroïde (WCS)** quand le WCS a été déplacé.
- Moments principaux, axes principaux et rayons de giration.

Plusieurs corps sont mesurés comme un seul ensemble, par rapport à son centre de masse. Un corps surfacique n'ajoute que son aire.

Le bouton à côté d'un nombre le copie. **Créer une expression** crée une expression `p1`, `p2`, et ainsi de suite. Les longueurs sont dans les unités de la pièce (mm ou in), les masses en kg.

## Créer un point au centre de masse

Crée un point au centre de masse. Avec **Associatif** coché, pour les corps de la pièce, il se déplace quand les corps ou les matériaux changent. Sinon, c'est un point simple.

## Conseils

- Sans Associatif, rien n'est enregistré dans la pièce.
