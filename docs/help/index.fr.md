---
title: Monge3D help
command: [help, shortcut-keys]
related: [sketch, extrude, add-component]
---

# Aide de Monge3D

Appuyez sur **F1** pour ouvrir la page de la boîte de dialogue en cours, au groupe où vous travaillez, ou celle du bouton sous le pointeur. Le **?** de la barre de titre d'une boîte de dialogue fait de même. Le champ en haut cherche dans toutes les pages.

**Raccourcis clavier**, dans le groupe Aide de l'onglet Outils, liste toutes les commandes qui ont une touche ; tapez un mot pour filtrer la liste.

![L'aide à côté de la boîte de dialogue Arrondi d'arête](shots/help/edge-blend-at-group.png)

## Premiers pas

- [Votre première pièce](getting-started/first-part.md) : esquisser un rectangle, l'extruder, percer un trou, arrondir une arête et enregistrer.
- [Votre premier assemblage](getting-started/first-assembly.md) : placer des pièces dans un assemblage et les contraindre.

## Fichiers et applications

- [Nouveau, Ouvrir, Enregistrer et Fermer](commands/new.md) : nouvelles pièces, nouveaux assemblages et mises en plan, enregistrement, fermeture, Préférences.
- [Import et export](commands/import-step.md) : STEP et STL en entrée ; STEP, IGES et assemblages complets en sortie.
- [Exporter en PDF, DXF, SVG et en images](commands/export-pdf.md) : une feuille de mise en plan en document, la fenêtre en image, Image haute résolution.
- [Export STL](commands/stl-export.md) : les triangles d'une pièce ou d'un assemblage, en un fichier ou un par composant.
- [Récupérer la session](commands/recover-session.md) : rouvrir le travail non enregistré du lancement précédent.
- [Applications](commands/modeling.md) : Modélisation, Mise en plan, Assemblages et Simulation.
- [Annuler, Rétablir et Répéter la commande](commands/undo.md) : les commandes de l'Accès rapide.

## Esquisse

- [Esquisse](commands/sketch.md) : Créer une esquisse, dessiner dans l'esquisse, Terminer l'esquisse.
- Courbes : [Ligne et Profil](commands/line.md), [Arc](commands/arc.md), [Cercle](commands/circle.md), [Rectangle](commands/rectangle.md), [Polygone](commands/polygon.md), [Ellipse](commands/ellipse.md), [Spline studio](commands/studio-spline.md), [Engrenage](commands/gear.md), [Point](commands/point.md).
- Modifier les courbes : [Congé](commands/fillet.md), [Chanfrein d'esquisse](commands/sketch-chamfer.md), [Ajustement rapide, Prolongement rapide, Créer un coin](commands/quick-trim.md), [Décalage de courbe](commands/offset-curve.md), [Symétrie de courbe](commands/mirror-curve.md), [Répétition de courbe](commands/pattern-curve.md), [Lignes dérivées](commands/derived-lines.md).
- Inclure : [Courbe d'intersection et Point d'intersection](commands/intersection-curve.md).
- Contraintes : [Cotes](commands/quick-dimension.md), [Contraintes géométriques](commands/geometric-constraints.md), [Contrainte automatique et relations trouvées](commands/auto-constrain.md), [Convertir en/depuis référence et Afficher/supprimer les contraintes](commands/convert-to-from-reference.md), [Ignorer la relation](commands/ignore-relation.md).
- Résolution : [Relâcher les cotes, Mode mécanisme et Animer la cote](commands/relax-dimensions.md).
- [Point d'accrochage](commands/snap-point.md) : les points auxquels le curseur s'accroche, dans une esquisse et dans le modèle.

## Fonctions

| Commande | Ce qu'elle crée |
|---|---|
| [Extrusion](commands/extrude.md) | Un volume ou une surface balayé depuis une section le long d'une direction. |
| [Révolution](commands/revolve.md) | Un volume ou une surface obtenu en tournant une section autour d'un axe. |
| [Trou](commands/hole.md) | Des trous simples, lamés, fraisés ou coniques aux points d'une esquisse. |
| [Bloc, Cylindre, Cône, Sphère](commands/block.md) | Un parallélépipède, une barre ronde, un cône ou une boule en une étape, sans esquisse. |
| [Bossage, Poche, Plot, Rainure, Gorge](commands/boss.md) | Des formes standard ajoutées à une face ou enlevées d'une face, sans esquisse. |
| [Nervure](commands/rib.md) | Une paroi mince ou un gousset à partir de courbes d'un même plan. |
| [Arrondi d'arête](commands/edge-blend.md) | Des arêtes arrondies de rayon constant ou variable. |
| [Arrondi de face](commands/face-blend.md) | Une face arrondie roulée entre deux ensembles de faces. |
| [Chanfrein](commands/chamfer.md) | Des arêtes chanfreinées. |
| [Filetage](commands/thread.md) | Des filetages symboliques ou détaillés sur des faces cylindriques. |
| [Coque](commands/shell.md) | Un corps creux d'une épaisseur de paroi donnée. |
| [Dépouille](commands/draft.md) | Des faces inclinées d'un angle pour le moulage. |
| [Répétition de fonction](commands/pattern-feature.md) | Des fonctions répétées selon des directions, autour d'un axe, sur des points ou le long d'une trajectoire. |
| [Symétrie de fonction](commands/mirror-feature.md) | Des fonctions reconstruites de l'autre côté d'un plan. |
| [Symétrie de géométrie, Répétition de géométrie](commands/mirror-geometry.md) | Des corps entiers copiés par symétrie ou répétés. |
| [Déplacer l'objet, Mise à l'échelle du corps](commands/move-object.md) | Des corps déplacés, copiés ou mis à l'échelle. |
| [Unir, Soustraire, Intersecter](commands/unite.md) | Des corps combinés. |
| [Ajuster le corps, Diviser le corps](commands/trim-body.md) | Un corps coupé par une face, un plan ou une section balayée. |
| [Supprimer le corps](commands/delete-body.md) | Des corps auxiliaires retirés de la pièce, l'historique conservé. |
| [Plan de référence](commands/datum-plane.md) | Un plan de référence. |
| [Axe de référence](commands/datum-axis.md) | Un axe de référence. |
| [DCS](commands/dcs.md) | Un repère de référence. |

- [Modifier les fonctions](commands/edit-parameters.md) : Modifier les paramètres, Modifier avec retour arrière, Désactiver, Réordonner, Rendre la fonction courante, Sélectionner toute la branche, Groupe de fonctions, Rompre le lien.
- [Supprimer, Renommer, Copier, Couper, Coller, Informations](commands/delete.md) : ce que font les menus contextuels des fonctions, des corps et des composants.

## Modélisation directe

- [Déplacer la face](commands/move-face.md) : déplacer ou tourner des faces d'un volume, les faces voisines suivant.
- [Supprimer la face](commands/delete-face.md) : retirer des trous, des arrondis et des bossages et refermer le corps.
- [Décalage de région](commands/offset-region.md) : des faces déplacées le long de leurs normales d'une distance.
- [Remplacer la face](commands/replace-face.md) : des faces mises à fleur d'un plan ou d'une autre face.
- [Redimensionner l'arrondi, Redimensionner le trou](commands/resize-blend.md) : changer le rayon d'un arrondi, ou les dimensions et la forme d'un trou.
- [Répétition de face](commands/pattern-face.md) : une poche, un trou ou un bossage copié sous forme de faces à d'autres endroits du corps.
- [Symétrie de face](commands/mirror-face.md) : une poche, un trou ou un bossage reproduit sous forme de faces par symétrie sur le corps.

## Courbes et surfaces

- Courbes : [Arc/cercle](commands/arc-circle.md), [Hélice](commands/helix.md), [Spline](commands/spline.md), [Projection de courbe et Courbe composite](commands/project-curve.md), [Courbe de raccord](commands/bridge-curve.md).
- [Par courbes](commands/through-curves.md) : une surface ou un volume passant par des sections.
- [Réglée](commands/ruled.md) : une surface ou un volume de droites entre deux chaînes de section.
- [Par maillage de courbes](commands/through-curve-mesh.md) : une surface passant par un réseau de courbes primaires et transversales.
- [Balayé, Balayage le long d'un guide et Tube](commands/swept.md) : des sections déplacées le long de guides, une section le long d'une trajectoire, un tube.
- [Plan délimité, Surface de remplissage, Surface à N côtés et Boucher les ouvertures](commands/bounded-plane.md) : des surfaces qui couvrent un contour fermé ou les trous d'une surface.
- [Liaison et Extension par loi](commands/bridge.md) : une surface entre deux arêtes, ou des génératrices à partir d'une courbe.
- [Prolonger la surface et Ajuster et prolonger](commands/extend-sheet.md) : des surfaces prolongées au-delà de leurs arêtes, ajustées sur un outil.
- [Mise en forme globale](commands/global-shaping.md) : un corps entier reporté d'une courbe de base sur une courbe de contrôle, plié, décalé, comprimé ou vrillé.
- [Ajuster la feuille et Annuler l'ajustement](commands/trim-sheet.md) : une surface coupée par des courbes, des faces ou des plans, ou une face qui retrouve sa surface entière.
- [Coudre, Découdre et Raccord](commands/sew.md) : des surfaces réunies, des corps séparés, une région remplacée par une surface.
- [Décalage de surface, Épaissir et Décaler la face](commands/offset-surface.md) : des faces copiées ou déplacées le long de leurs normales, une surface rendue volumique.

## Tôlerie

- [Patte, Tombé et Tombé de contour](commands/tab.md) : la tôle, ses tombés et les Préférences de tôlerie.
- [Pli, Décrochement, Déplier, Replier et Bord tombé](commands/bend.md) : plier le long de lignes d'esquisse, déplier temporairement, replier une arête.
- [Coin fermé et Coin brisé](commands/closed-corner.md) : fermer et dégager les coins, arrondir ou chanfreiner le contour.
- [Développé et Volume à plat](commands/flat-pattern.md) : le flan en corps ou en courbes, exporté en DXF.

## Assemblages

- [Ajouter un composant](commands/add-component.md) : placer des pièces dans l'assemblage.
- [Contraintes d'assemblage](commands/assembly-constraints.md) : positionner les composants les uns par rapport aux autres.
- [Déplacer le composant](commands/move-component.md) : déplacer ou tourner des composants sans les contraindre.
- [Vues éclatées](commands/explode.md) : des vues éclatées, faites à la main ou automatiquement.
- [Jeu d'assemblage](commands/assembly-clearance.md) : interférences, contacts et jeux entre composants.
- [Pièce de travail et pièce affichée](commands/make-work-part.md) : modifier un composant en place, l'ouvrir seul, remonter.
- [Nouveau composant et modifications de composants](commands/new-component.md) : nouveaux composants et parents, Remplacer le composant, Rendre unique, Déformer le composant, Propriétés du composant.
- [Répétition de composant et Symétrie d'assemblage](commands/pattern-component.md) : des copies de composants en lignes, en cercles, sur des répétitions de fonction ou par symétrie.
- [États de chargement et désactivation](commands/show-exact.md) : composants Exact et Allégé, Options de chargement de l'assemblage, composants désactivés.
- [Dispositions et ensembles d'affichage](commands/arrangements.md) : plusieurs jeux de positions d'un même assemblage, et ce que chaque composant affiche.
- [Lien de géométrie et fonctions d'assemblage](commands/geometry-linker.md) : géométrie copiée d'une pièce à l'autre, Promouvoir le corps, Enlèvement de matière d'assemblage.
- [Familles de pièces](commands/part-families.md) : de nombreuses pièces à partir d'un modèle et d'une table.
- [Bibliothèque de réutilisation](commands/reuse-library.md) : vis, écrous, rondelles et goupilles standard.
- [Insérer une fixation](commands/insert-fastener.md) : une vis, une rondelle et un écrou dans un trou, contraints.
- [Modifier le composant réutilisable](commands/edit-reusable-component.md) : changer en place la taille ou la longueur d'une pièce de bibliothèque.

## PMI

- [Cotes PMI](commands/pmi.md) : l'application PMI, et des cotes avec tolérances sur le modèle.
- [Annotations PMI](commands/feature-control-frame.md) : cadres de tolérance, références, notes et symboles d'état de surface.

## Mises en plan

- [Vue de base](commands/base-view.md) : la première vue d'une pièce sur une feuille de mise en plan.
- [Vue projetée](commands/projected-view.md) : des vues projetées depuis une vue parente.
- [Vue en coupe](commands/section-view.md) : une coupe le long d'une ligne de coupe, hachurée.
- [Cotes](commands/quick-dimension.md) : des dimensions sur une mise en plan ou dans une esquisse.

## Simulation

- [Nouvelle étude](commands/new-study.md) : une analyse de contraintes, vibratoire ou thermique d'une pièce.
- [Modes vibratoires](commands/vibration-modes.md) : fréquences et déformées propres.
- [Analyse thermique](commands/temperature.md) : température en régime permanent, convection et flux de chaleur.
- [Maillage tétraédrique 3D](commands/3d-tetrahedral-mesh.md) : les éléments.
- [Contraintes](commands/fixed-constraint.md) : Fixe, Épinglé, Appui simple, Défini par l'utilisateur et Déplacement imposé.
- [Chargements](commands/force.md) : Force, Pression, Couple, Palier et Gravité.
- [Contacts](commands/contacts.md) : comment les composants d'une étude d'assemblage tiennent ensemble.
- [Résoudre](commands/solve.md) : vérifier le modèle et le résoudre.
- [Résultats](commands/results.md) : isovaleurs, déformée et sondage.

## Analyse

- [Mesurer](commands/measure.md) : distances, angles, rayons, longueurs et aires, avec expressions.
- [Mesurer le corps](commands/measure-body.md) : volume, masse et centre de gravité d'un ou plusieurs corps.
- [Analyse de forme](commands/face-curvature.md) : analyses de courbure, de reflets, de dépouille et de sections.

## Affichage

- [Orienter la vue et vues nommées](commands/named-views.md) : vues standard, Aligner la vue, vues enregistrées, référence de rotation.
- [Cadrer, zoomer et déplacer](commands/fit.md) : cadrer la vue, perspective.
- [Style de rendu et arrière-plan](commands/shaded-with-edges.md) : styles ombré et filaire, arrière-plan, Analyse de face.
- [Afficher et masquer](commands/show-and-hide.md) : masquer des objets, par sélection ou par type.
- [Calques](commands/layer-settings.md) : Paramètres des calques et Déplacer vers le calque.
- [Modifier l'affichage de l'objet](commands/edit-object-display.md) : couleur, traits, transparence, Affichage du repère, Mettre en valeur la pièce de travail.
- [Modifier la section et Section de coupe](commands/clip-section.md) : couper la vue pour voir à l'intérieur.
- [Fenêtres et dispositions](commands/window-layout.md) : fenêtres en groupes d'onglets, une fenêtre divisée en vues.
- [Sélection avancée](commands/advanced-selection.md) : trouver des objets par type, nom, attribut, couleur, calque ou taille.
- [Groupes du ruban](commands/ribbon-groups.md) : comment le ruban s'adapte à une fenêtre étroite, et Plus de groupes.

## Outils

- [Expressions](commands/expressions.md) : valeurs nommées et formules.
- [Image matricielle](commands/raster-image.md) : une image sur un plan, sur laquelle esquisser.
- [Matériaux](commands/assign-materials.md) : Affecter les matériaux, Gérer les matériaux, Matériau visuel.
- [Repère de travail](commands/wcs-dynamics.md) : déplacer, orienter et afficher le WCS.
- [Animation](commands/animation.md) : piloter des expressions et des contraintes dans le temps, Film d'animation.
- [Journaux et films](commands/record.md) : enregistrer et modifier des journaux, filmer la fenêtre, Plateau tournant.

## Journaux

- [Journaux](journals/index.md) : enregistrer, modifier, exécuter et suivre pas à pas des journaux JavaScript et Python ; la [référence de l'API](journals/api.md), les [types de fonctions](journals/features.md) et des [exemples](journals/examples.md).
- [Monge3D en serveur MCP](journals/mcp.md) : un client de modèle de langage pilote une pièce, avec ou sans fenêtre.

## Rendu

- [Scène et lumières](commands/lights.md) : des scènes toutes prêtes et vos propres lumières.
- [Studio à lancer de rayons](commands/ray-traced-studio.md) : la scène Studio calculée par lancer de rayons dans la fenêtre graphique, ses préférences et la carte graphique.

## Souris et clavier

| Action | Comment |
|---|---|
| Tourner la vue | Glisser avec le bouton du milieu |
| Déplacer la vue | Maj et glisser avec le bouton du milieu |
| Zoomer | Molette, ou Ctrl et glisser avec le bouton du milieu |
| OK dans une boîte de dialogue | Clic du bouton du milieu, ou Entrée |
| Annuler une boîte de dialogue | Échap |
| Répéter la dernière commande | F4 |
| Trouver une commande par son nom | Champ Rechercher une commande du ruban |
