---
title: Pattern Feature
command: pattern-feature
related: [mirror-feature, hole, extrude]
---

# Répétition de fonction

Répète des fonctions selon une ou deux directions, autour d'un axe, vers des points ou le long d'un trajet. Les copies suivent l'original.

Onglet Accueil > groupe Fonction.

![La boîte de dialogue Répétition de fonction](shots/patterns/pattern-along.png)

## Procédure

1. Créez un trou avec [Trou](hole.md).
2. Choisissez Répétition de fonction et sélectionnez le trou.
3. Gardez Linéaire, choisissez une direction, Nombre 4, pas de 20.
4. Cliquez sur OK.

## Fonctions à répéter

**Sélectionner une fonction** : des fonctions telles qu'un [Trou](hole.md), dans la fenêtre graphique ou dans le Navigateur de pièce.

## Définition de la répétition

**Disposition** : Linéaire, Circulaire, Général ou Le long de.

### Linéaire

- **Direction 1** : **Définir le vecteur** et **Inverser la direction**.
- **Espacement** : Nombre et pas, Nombre et étendue, ou Pas et étendue, avec les champs correspondants **Nombre**, **Distance de pas** et **Distance de travée**. Nombre 2 et Distance de pas 10 mm par défaut.
- **Symétrique** : des occurrences des deux côtés de l'original.
- **Utiliser la direction 2** : une seconde direction, pour une grille.

### Circulaire

- **Axe de rotation** : **Définir le vecteur**, **Inverser la direction** et un point de l'axe.
- **Direction angulaire** : Nombre, Angle de pas, Angle d'ouverture en degrés. Nombre 4 sur un Angle d'ouverture de 360 par défaut.

### Général

- **De** : l'emplacement de l'original.
- **Vers** : les emplacements des occurrences. Une esquisse donne tous ses points.

### Le long de

- **Sélectionner le chemin** : des courbes ou une esquisse.
- **Méthode de trajectoire** : Translater (orientation conservée) ou Rigide (tourne avec le trajet).
- **% de longueur d'arc** : l'espacement en pourcentage de la longueur du trajet.

## Points d'occurrence

Cliquez sur un point d'occurrence pour l'exclure. **Tout réactiver** les rétablit. Les copies impossibles à appliquer sont omises et signalées ici en rouge.

## Méthode de répétition

Simple.

## Aperçu

**Aperçu** affiche le résultat. **Afficher le résultat** l'applique sans fermer la boîte de dialogue.

## Conseils

- Pour répéter un corps, utilisez Répétition de géométrie.
