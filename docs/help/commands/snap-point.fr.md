---
title: Snap Point
command: [snap-point, enable-snap-point, clear-snap-point, end-point, mid-point, control-point, arc-center, quadrant-point, intersection, existing-point, tangent-point, point-on-face]
related: [sketch, point, line]
---

# Point d'accrochage

Définit les points auxquels le curseur s'accroche quand vous donnez un point. Un symbole à côté du curseur indique le point trouvé.

Dans une esquisse : le groupe **Point d'accrochage** du ruban d'esquisse. Dans le modèle : une barre en haut de la fenêtre graphique quand une boîte de dialogue attend un point.

![La barre Point d'accrochage quand une boîte de dialogue attend un point](shots/snappoints/snap-bar.png)

## Options

- **Activer le point d'accrochage** : désactivé, le point est là où vous cliquez.
- **Effacer le point d'accrochage** (barre du modèle) : désactive tous les types.

| Type | S'accroche à |
|---|---|
| Point d'extrémité | extrémités des courbes et des arêtes |
| Point milieu | milieux des courbes et des arêtes |
| Point de contrôle | points de définition d'une courbe ; désactivé par défaut |
| Intersection | croisements de deux courbes |
| Centre de l'arc | centre d'un arc ou d'un cercle |
| Point de quadrant | points d'un cercle à 0, 90, 180 et 270 degrés |
| Point existant | points existants |
| Point de tangence | point tangent sur un arc depuis le dernier point ; esquisse seulement |
| Point sur courbe | n'importe quel point d'une courbe |
| Point sur face | n'importe quel point d'une face ; modèle seulement |
