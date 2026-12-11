---
title: Extend Sheet and Trim and Extend
command: [extend-sheet, trim-and-extend]
related: [trim-sheet, bridge, sew]
---

# Prolonger la surface et Ajuster et prolonger

Les deux font croître une feuille au-delà de ses arêtes.

Onglet Surface > groupe Opérations de surface (**Prolonger la surface**) et groupe Combiner (**Ajuster et prolonger**).

![La boîte de dialogue Prolonger la surface](shots/surfaceedit/extend-sheet-dialog.png)

## Prolonger la surface

Fait croître une feuille au-delà d'arêtes de bord. Chaque arête doit être un côté d'isoparamétrique d'une face, ou une arête droite d'une face plane.

- **Arête** : les arêtes à prolonger.
- **Limite** : **Décalage** d'une **Distance** (5 mm par défaut), ou **Jusqu'à la sélection** jusqu'à une face ou un plan.
- **Paramètres** : **Forme du prolongement de surface**, **Courbure naturelle** ou **Tangence**.
- **Forme du prolongement d'arête**, aussi dans Paramètres : la façon dont les bords voisins se prolongent.
- **Automatique** : ils suivent leurs propres isoparamétriques ; sur une face plane, ils doivent être droits.
- **Tangence** : ils se prolongent selon leur tangente. Refusé si l'un d'eux part le long de l'arête prolongée.
- **Orthogonal** : le prolongement part d'équerre à l'arête. Refusé sur une face courbe dont les isoparamétriques ne sont pas d'équerre à l'arête.

## Ajuster et prolonger

- **Type** : **Jusqu'à la sélection** prolonge les arêtes de la cible jusqu'à l'outil et ajuste à cet endroit. **Créer un coin** prolonge et ajuste deux feuilles là où elles se croisent, puis les coud.
- **Cible** : **Sélectionner une face ou une arête**. Les arêtes sélectionnées gardent le côté de la cible opposé à elles. Avec Créer un coin, **Inverser la direction** le retourne.
- **Outil** : une face ou une arête, ou un plan avec Jusqu'à la sélection. **Inverser la direction** garde l'autre côté.
- **Paramètres** : **Forme du prolongement de surface**, Courbure naturelle ou Tangence.
