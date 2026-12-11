---
title: Ruled
command: ruled
related: [through-curves, swept, bounded-plane]
---

# Réglée

Relie deux chaînes de section par des droites.

Onglet Surface > groupe Surface.

![La boîte de dialogue Réglée](shots/surfacesections/ruled-dialog.png)

## Chaîne de section 1 et Chaîne de section 2

**Sélectionner une courbe ou un point** : des courbes ou des arêtes, ou un point pour l'une des deux chaînes (donne un cône). Une chaîne orientée en sens inverse est retournée pour suivre la première.

## Alignement

| Méthode | Fait correspondre |
|---|---|
| **Paramètre** | Des fractions égales de chaque chaîne entière. |
| **Par points** | Les segments un à un, depuis les coins les plus proches. Exige le même nombre de segments. |
| **Longueur d'arc** | Des fractions égales de longueur. |
| **Distance** | Des hauteurs égales le long d'un vecteur. Chaînes ouvertes. |
| **Angle** | Des angles égaux autour d'un axe. Chaînes ouvertes. |
| **Courbe d'épine** | Des plans perpendiculaires à une épine. Chaînes ouvertes. |
| **Développable** | Des points donnant une surface développable. Chaînes sans angle vif, toutes deux ouvertes ou toutes deux fermées. |

Avec des chaînes ouvertes, le résultat ne couvre que la partie commune aux deux.

## Booléen

**Booléen** : Aucun (par défaut), Unir, Soustraire ou Intersecter. **Sélectionner un corps** désigne la cible.

## Paramètres

**Type de corps** : **Volumique** ou **Feuille**. Des chaînes fermées donnent un volume par défaut.

**G0 (position)** : l'écart admis entre la surface et les chaînes, 0,01 mm par défaut. Pour Longueur d'arc, Distance, Angle, Courbe d'épine et Développable.
