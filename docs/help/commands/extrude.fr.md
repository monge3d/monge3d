---
title: Extrude
command: extrude
related: [revolve, hole, sketch]
---

# Extrusion

Balaie une coupe selon une direction pour créer un corps volumique, ou une feuille si la coupe est ouverte.

Onglet Accueil > groupe Fonction.

![Boîte de dialogue Extrusion avec une poignée sur la coupe](shots/handles/extrude-handle.png)

## Coupe

**Sélectionner une courbe** : une esquisse, certaines de ses courbes, des régions ou des courbes dans l'espace. **Coupe d'esquisse** crée une nouvelle esquisse et vous ramène à la boîte de dialogue.

## Direction

Laissez **Définir le vecteur** vide pour utiliser la direction déduite. **Inverser la direction** la retourne.

## Limites

Choisissez un type pour **Début** et **Fin** :

| Type | S'arrête |
|---|---|
| Valeur | À une **Distance** de la coupe. Par défaut : Début 0, Fin 25. |
| Valeur symétrique | À la même distance des deux côtés. Fixe les deux limites. |
| Jusqu'au suivant | Sur la face suivante du corps. |
| Jusqu'à la sélection | Sur des faces, un plan ou un corps que vous sélectionnez. |
| Jusqu'au prolongement | Sur le plan d'une face plane que vous sélectionnez. |
| À travers tout | À travers tout le corps. |

Début et Fin ne peuvent pas être égaux. À travers tout exige un booléen autre que Aucun. Vous pouvez aussi faire glisser la poignée dans la fenêtre graphique.

Avec Jusqu'à la sélection et Jusqu'au prolongement, **Distance** (0 par défaut) décale la limite le long de la direction. La coupe doit tout de même aboutir sur la face ou le corps.

## Booléen

**Booléen** : Déduit, Aucun, Unir, Soustraire ou Intersecter. **Sélectionner un corps** désigne la cible. Une feuille, ou une pièce sans corps volumique, prend Aucun.

## Dépouille

**Depuis la limite de début** incline les flancs d'un **Angle** (2° par défaut). Exige une limite de début de type Valeur.

## Décalage

Décale la coupe avant le balayage :

- **Un seul côté** : un décalage **Fin**.
- **Deux côtés** : un décalage **Début** et un décalage **Fin**.
- **Symétrique** : un décalage **Fin** positif, des deux côtés.

Indisponible pour les courbes dans l'espace.

## Paramètres

**Type de corps** : Volumique ou Feuille. Une coupe ouverte donne toujours une feuille.

## Aperçu

**Aperçu** montre le résultat. **Afficher le résultat** l'applique sans fermer la boîte de dialogue.
