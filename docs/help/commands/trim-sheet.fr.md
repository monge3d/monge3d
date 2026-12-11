---
title: Trim Sheet and Untrim
command: [trim-sheet, untrim]
related: [extend-sheet, sew, project-curve]
---

# Ajuster la feuille et Annuler l'ajustement

Coupez une feuille par des limites, ou rendez à une face sa surface entière.

Onglet Surface > groupe Combiner.

![La boîte de dialogue Ajuster la feuille](shots/surfaceedit/trim-sheet-dialog.png)

## Ajuster la feuille

- **Cible** : **Sélectionner un corps surfacique**.
- **Frontière** : **Sélectionner un objet** accepte des courbes, des faces et des plans. Les courbes sont projetées sur la feuille.
- **Direction de projection** : **Normal à la face** (par défaut), **Normal au plan de la courbe** ou **Le long du vecteur**, qui a **Inverser la direction**. Sauf avec Normal à la face, **Projeter des deux côtés** est proposé, coché par défaut.
- **Région** : **Sélectionner la région**, un point sur la feuille, puis **Conserver** (par défaut) ou **Abandonner**.

Les morceaux séparés deviennent des feuilles séparées.

## Annuler l'ajustement

Copie chaque face en feuille sur sa surface entière : un plan reçoit le rectangle qui entoure la face, un cylindre ou un cône son tour complet, une face de forme libre sa surface entière.

- **Face** : les faces à désajuster.
