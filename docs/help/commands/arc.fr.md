---
title: Arc
command: arc
related: [line, circle, fillet, quick-dimension]
---

# Arc

Trace un arc de cercle. Saisissez les valeurs dans les champs près du curseur au lieu de cliquer.

Ruban Esquisse > groupe Courbe. Touche `A`.

![Un arc par trois points](shots/curves/arc-by-three-points.png)

## Procédure

1. Choisissez Arc et gardez Arc par 3 points.
2. Cliquez le début et la fin.
3. Cliquez un troisième point pour régler le bombé.

## Méthode d'arc

- **Arc par 3 points** : point de départ, point d'extrémité, puis un troisième point ou un **Rayon**. Trois points alignés sont refusés («  The three points of an arc cannot be aligned  »), de même qu'un rayon trop petit pour les extrémités.
- **Arc par centre et extrémités** : centre, point de départ (le **Rayon**), puis point d'extrémité ou **Angle de balayage**. Un balayage ou un rayon nul est refusé.

## Conseils

- Dans Profil, réglez Type d'objet sur Arc pour poursuivre une chaîne par un arc.
- [Congé](fillet.md) arrondit le coin entre deux courbes par un arc.
