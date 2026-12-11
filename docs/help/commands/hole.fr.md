---
title: Hole
command: hole
related: [extrude, edge-blend, chamfer, sketch]
---

# Trou

Perce des trous simples, lamés, fraisés, coniques, de passage ou taraudés sur des points.

Onglet Accueil > groupe Fonction. Demande un corps volumique.

![Boîte de dialogue Trou](shots/dialogs/hole-direction-refused.png)

## Type

- **Trou général** : vous donnez le diamètre et la forme.
- **Trou de passage de vis** : ISO, dimensionné d'après une vis et un ajustement.
- **Trou taraudé** : filetage ISO métrique.

## Position

**Définir le point** : une esquisse, des points d'esquisse, des fonctions point ou des sommets. **Coupe d'esquisse** dessine de nouveaux points. Le nombre de trous s'affiche sous la liste.

## Direction

**Direction du trou** :

- Normal à l'esquisse, vers le corps
- Normal à la face
- Le long du vecteur, avec **Inverser la direction**
- Le long de la normale à l'esquisse
- Contre la normale à l'esquisse

Les directions liées à l'esquisse demandent que tous les points soient dans une même esquisse. Une direction qui ne perce rien est refusée et OK reste grisé.

## Forme et dimensions

Trou général, **Forme** :

| Forme | Champs |
|---|---|
| Simple | Diamètre |
| Lamé | Diamètre du lamage (supérieur au Diamètre) et Profondeur du lamage |
| Fraisé | Diamètre du fraisage (supérieur au Diamètre) et Angle du fraisage |
| Conique | Diamètre et Angle de conicité |

Trou de passage de vis :

- **Forme** : Simple, Lamé (vis à tête cylindrique) ou Fraisé.
- **Type de vis** (fraisé) : **Tête fraisée, 7721** (têtes ISO 2009 et ISO 7046, fraisure ISO 15065, jusqu'à M10) ou **Tête fraisée à six pans creux, 10642** (90 degrés, tête affleurante).
- **Taille de vis** : uniquement les tailles de ce type. Les tailles supérieures demandent un Trou général.
- **Cadrer** : Fermer (H12), Normal (H13) ou Large (H14).

Trou taraudé : **Taille**, **Profondeur de filetage** (Complet, de 1,0 à 3,0 fois le diamètre, ou Personnalisé avec **Profondeur du filetage**) et **Rotation** (Pas à droite ou Pas à gauche).

**Limite de profondeur** : Valeur, Jusqu'à la sélection, Jusqu'au suivant ou À travers le corps (par défaut).

- Valeur : **Profondeur**, plus **Profondeur jusqu'à** (Fond du cylindre ou Pointe du cône) et **Angle de pointe** (118 degrés par défaut), sauf pour Conique.
- Jusqu'à la sélection : **Sélectionner un objet** désigne la face ou le plan d'arrêt.

## Chanfrein

**Chanfrein de début** et **Chanfrein de fin**, chacun avec **Décalage** (0,6 mm) et **Angle** (45 degrés). Un Trou taraudé prend un **Diamètre** à la place du **Décalage**, par défaut celui du filetage.

- Chanfrein de début : pas pour les formes Fraisé ou Conique.
- Chanfrein de fin : À travers le corps uniquement, pas pour Conique.

## Booléen

**Booléen** : Aucun ou Soustraire (par défaut). **Sélectionner un corps** désigne la cible.

## Paramètres

**Prolonger le début**.

## Aperçu

**Aperçu** montre le résultat. **Afficher le résultat** l'applique sans fermer la boîte de dialogue.
