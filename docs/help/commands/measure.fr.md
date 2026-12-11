---
title: Measure
command: measure
related: [measure-body, add-component, assembly-constraints, base-view]
---

# Mesurer

Donne des distances, angles, rayons, longueurs et aires sans modifier le modèle.

Onglet Analyse > groupe Mesurer. Ctrl+Maj+M.

Sélectionnez les objets dans la fenêtre graphique. Les résultats s'affichent dans la boîte de dialogue ; le bouton à côté d'un résultat copie sa valeur.

![Distance minimale et maximale entre deux objets](shots/measuremethods/minimum-maximum.png)

## Objet à mesurer

- **Objet** (par défaut) : arêtes, faces, corps et points.
- **Point** : un point que vous définissez.
- **Vecteur** : une arête droite, une face (normale d'un plan, axe d'un cylindre ou d'un cône) ou un élément de référence.
- **Ensemble d'objets** et **Ensemble de points** : plusieurs sélections mesurées comme un seul élément. **Nouvel ensemble** ferme l'ensemble.

La **Liste** montre les sélections dans l'ordre. Sur une ligne, utilisez **Retirer** et **Monter** (sauf en Libre) : l'ordre forme les paires. Cliquez dans le vide pour vider la liste.

## Méthode de mesure

Quels éléments de la liste sont mesurés ensemble :

- **Libre** : un élément, ou deux. Une troisième sélection recommence.
- **Paires d'objets** : 1-2, 3-4.
- **Chaîne d'objets** : 1-2, 2-3.
- **Depuis l'objet de référence** : 1-2, 1-3.

Les trois dernières prennent jusqu'à dix éléments. La méthode, les paramètres et le filtre sont conservés pendant la session.

## Paramètres

- **Vecteur de projection** : Aucun, Vecteur déduit, Deux points, un axe du repère de travail (Axe XC à Axe -ZC), ou Par coefficients (I, J, K).
- **Associatif** : les expressions créées à partir des résultats sont remesurées après chaque modification.
- **Figer à l'horodatage courant** : avec Associatif, les fonctions suivantes ne changent pas la valeur mesurée.
- **Afficher l'annotation** : la boîte de dialogue reçoit OK et Appliquer, qui conservent la mesure dans la pièce, sous Mesures dans le Navigateur de pièce.
- **Utiliser la géométrie sous-jacente** : une face plane compte comme son plan, une face de révolution comme son axe, une arête comme sa droite ou son cercle complet.

![Plans sous-jacents](shots/measuremethods/underlying-planes.png)

## Filtre de résultats

Affichez ou masquez les résultats **Distance**, **Courbe/arête**, **Angle**, **Face** et **Corps**. Les coordonnées s'affichent toujours.

![Résultats sans l'angle](shots/measuremethods/filter-without-angle.png)

## Résultats

- Deux éléments : distance minimale, Delta X, Y et Z, distance maximale, distance projetée, entraxe, angle et angle extérieur.
- Un ensemble seul : nombre, longueur totale, aire totale, volume total, aire totale de surface, masse totale et centre géométrique.

Un résultat impossible à calculer est omis, avec une note.

## Créer une expression

**Créer une expression**, à côté d'un nombre seul, crée une expression `p1`, `p2`, ... : une longueur, un angle, ou un nombre sans unité pour une aire, un volume ou une masse. Avec **Associatif** coché, sa formule est verrouillée dans Expressions. Si elle finit par dépendre d'elle-même, elle garde sa dernière valeur et affiche Non mesuré.

## Mesurer le corps

Voir [Mesurer le corps](measure-body.md).

## Conseils

- Sans Afficher l'annotation ni Créer une expression, rien n'est enregistré dans la pièce.
- Pour positionner des composants, utilisez [Contraintes d'assemblage](assembly-constraints.md).
