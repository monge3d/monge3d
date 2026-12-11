---
title: Import and Export
command: [import-step, import-iges, import-stl, export-step, export-iges, export-3mf, export-assembly]
related: [new, stl-export, export-pdf]
---

# Importer et exporter

Lit les formats STEP, IGES et STL. Écrit les formats STEP, IGES, 3MF et STL.

Onglet Fichier. Les exports sont sous **Exporter**. Vous pouvez aussi déposer un fichier STEP ou IGES sur la fenêtre.

![Un fichier STEP importé comme corps](shots/openstep/open-step.png)

## Importer un STEP

**Importer un STEP** : un fichier .step ou .stp. Chaque volume devient un corps sans historique.

- **Importer dans** : Pièce de travail ou Nouvelle pièce. Demandé uniquement quand la pièce contient déjà quelque chose.
- Dans la pièce de travail, un assemblage est aplati en corps. Dans une pièce vide ou une Nouvelle pièce, un assemblage s'ouvre comme un assemblage de nouvelles pièces.

## Importer un IGES

**Importer un IGES** : un fichier .igs ou .iges, avec ses couleurs. Même boîte de dialogue que Importer un STEP. Les coques fermées deviennent des volumes ; les surfaces ouvertes sont ignorées.

## Importer un STL

**Importer un STL** : les triangles forment un corps à facettes.

- **Nom du fichier** et **Unités** : Millimètres, Pouces ou Mètres.
- **Convertir en volume si fermé** : un maillage fermé devient un corps volumique.
- **Angle d'arête** : 30 degrés par défaut, quand le maillage n'est pas converti en volume.
- **Importer dans**, comme pour Importer un STEP.

## Exporter en STEP

- **Nom du fichier**.
- **Exporter vers** > **Objets à exporter** : chaque corps volumique, chaque composant, ou les objets que vous sélectionnez.
- **Options** > **Exporter sous** : AP214 ou AP242. AP242 par défaut quand la pièce porte des PMI.
- **Inclure les PMI** : AP242 uniquement, quand la pièce porte des PMI ou est un assemblage.

## Exporter en IGES

**Exporter en IGES** : les corps volumiques dans un fichier .igs. **Nom du fichier** et **Objets à exporter** uniquement.

## Export 3MF

**Export 3MF** : les corps avec leurs noms et leurs couleurs, pour l'impression 3D. **Tolérance de corde** (0,08 mm), **Tolérance angulaire** (30 degrés), **Unités** : Millimètres, Pouces ou Mètres.

## Exporter l'assemblage

**Exporter l'assemblage** : copie l'assemblage affiché et toutes ses pièces, membres de bibliothèque compris, dans un seul dossier qui s'ouvre partout.

## Conseils

- Pour l'export STL, voir [Export STL](stl-export.md). Pour une feuille de mise en plan, voir [Exporter en PDF, DXF et SVG](export-pdf.md).
