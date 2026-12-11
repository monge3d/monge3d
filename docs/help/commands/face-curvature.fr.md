---
title: Shape Analysis
command: [face-curvature, curve-curvature, reflection, draft-analysis, section-analysis, surface-continuity, deviation-gauge]
related: [shaded-with-edges, through-curves]
---

# Analyse de forme

Montre la régularité des courbes et des faces. Chaque analyse est conservée dans le Navigateur de pièce, où son menu permet de la **Modifier** ou de la **Supprimer**.

Onglet Analyse > groupe Analyse de forme.

![Courbure de face colorant un corps](shots/curvature/shade.png)

## Courbure de courbe

Un peigne d'aiguilles le long des courbes ou des arêtes, plus longues là où elles se courbent davantage. **Courbe** : les courbes. **Peigne** : **Inverser la direction**, **Afficher max/min**, **Afficher les inflexions**. **Analyse** liste le maximum, le minimum et les inflexions.

## Courbure de face

Colore les faces selon leur courbure. **Type de résultat** : Gaussienne, Moyenne, Minimum, Maximum ou Rayon. **Légende** : **Fixer la plage de données** garde la plage quand le modèle change.

## Réflexion

Des bandes réfléchies qui révèlent les ruptures de tangence ou de courbure. **Image** : Lignes noires, Lignes noires et blanches ou Lignes colorées. **Direction des lignes** : Horizontale ou Verticale. **Épaisseur des lignes**.

## Analyse de dépouille

Colore les faces selon leur dépouille par rapport à une **Direction de tirage** (**Définir le vecteur**), entre des **Limites** en degrés. **Coupler les limites** les garde égales. **Tout inverser** retourne les faces de la **Cible**.

## Analyse de coupe

Des peignes le long de coupes des faces par des **Plans parallèles**. **Affichage de l'analyse** : **Afficher le peigne**, **Pic**, **Inflexion**. **Paramètres** : **Direction des aiguilles** Intérieur ou Extérieur. **Analyse** liste le maximum et le minimum de chaque coupe.

## Continuité de surface

Groupe Relation. Contrôle le raccordement des faces : sélectionnez des arêtes, ou des faces pour contrôler chaque arête commune à deux d'entre elles.

- **Contrôle de continuité** : **G0 (position)**, écart en mm ; **G1 (tangence)**, angle entre les normales en degrés ; **G2 (courbure)**, saut de courbure, selon le **Contrôle de courbure** En section, Gaussienne, Moyenne ou Absolu.
- **Affichage de l'analyse** : **Échelle des aiguilles**, **Aiguilles** par arête, **Afficher l'étiquette** (un point à chaque maximum), **Marquage de tolérance** (vert dans les **Tolérances**, rouge au-delà), **Afficher seulement hors tolérance**.
- **Analyse** liste le maximum de chaque contrôle par arête.

## Jauge d'écart

Groupe Relation. Colore les faces selon leur distance à une référence.

- **Sélectionner un objet** : les faces ou les corps à contrôler.
- **Sélectionner l'objet de référence** : des faces, des arêtes, des courbes ou un plan de référence. Par rapport à des faces ou à un plan, la distance est signée.
- **Couleurs** : Dégradé (vert à zéro, rouge jusqu'au plus grand écart positif, bleu jusqu'au plus grand écart négatif) ou Par paliers selon les tolérances **Intérieure** et **Extérieure**. **Valeur absolue** supprime le signe.
- **Analyse** donne le maximum, le minimum, la moyenne, et les points à l'intérieur de chaque tolérance.
