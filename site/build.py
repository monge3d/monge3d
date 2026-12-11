#!/usr/bin/env python3
# SPDX-FileCopyrightText: 2026 Monge3D contributors
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Builds the project website into site/_out. Standard library only.

    site/build.py             the full site, English at / and French at /fr/
    site/build.py --holding   a single holding page, for the time before the first release

The pages carry no version number and no date: nothing in them goes stale by itself.
Every link that leaves the site goes through a short path (`LINKS`) that the web
server redirects, so the pages never name the forge that hosts the code.
The pages load no script and nothing from another host.
The in-app help (docs/help) is published at /docs/ and /fr/docs/ by the same run.
"""

import html
import re
import shutil
import struct
import sys
from pathlib import Path

SITE = Path(__file__).resolve().parent
REPO = SITE.parent
OUT = SITE / "_out"
HELP = REPO / "docs" / "help"
# The app generates these two pages from its declarations at its own build (decision 466);
# they are not in docs/help, so a link to them shows its text and no link.
GENERATED_PAGES = {"journals/api", "journals/features"}
ORIGIN = "https://monge3d.org"

# The web server must redirect each of the paths. site/README.md gives the targets.
# Reports go to the tracker of the forge, which takes sign-in through Codeberg, GitHub or GitLab.
LINKS = {
    "download": "/download",
    "releases": "/releases",
    "source": "/source",
    "issues": "/issues",
    "kofi": "https://ko-fi.com/emoncode",
    "licence": "/licence",
}

FONTS = [
    "ibm-plex-sans-latin-400-normal.woff2",
    "ibm-plex-sans-latin-500-normal.woff2",
    "ibm-plex-sans-latin-600-normal.woff2",
    "ibm-plex-mono-latin-400-normal.woff2",
    "IBM-Plex-OFL-1.1.txt",
]

# (file under site/shots, key of its caption)
SHOTS = [
    ("modeling.png", "shot_modeling"),
    ("drawing.png", "shot_drawing"),
    ("assembly.png", "shot_assembly"),
    ("simulation.png", "shot_simulation"),
]

TEXT = {
    "en": {
        "lang_name": "English",
        "title": "Monge3D: free parametric mechanical CAD",
        "description": "Monge3D is a free parametric CAD modeller for mechanical parts, "
        "assemblies and drawings, with the ergonomics of the professional tools. "
        "Local, offline, AGPL.",
        "tagline": "Free parametric mechanical CAD",
        "lead": "Parts, assemblies and drawings, with the working habits of the "
        "professional modellers. On your machine, offline, and free software for good.",
        "cta_download": "Download",
        "cta_source": "Source code",
        "cta_kofi": "Support on Ko-fi",
        "platforms": "Windows, Debian and Ubuntu, and your own server",
        "nav_features": "Features",
        "nav_principles": "Principles",
        "nav_made": "How it is made",
        "nav_download": "Download",
        "nav_home": "Home",
        "nav_help": "Help",
        "nav_install": "Install",
        "docs_suffix": "Monge3D help",
        "docs_all": "All help pages",
        "docs_related": "Related pages",
        "docs_untranslated": "This page is not translated yet.",
        "h_shots": "A look",
        "shot_modeling": "Modeling: history, sketches, features and direct edits on one ribbon.",
        "shot_drawing": "Drafting: sheets, views, dimensions and geometric tolerances.",
        "shot_assembly": "Assemblies: components positioned by constraints.",
        "shot_simulation": "Simulation: stresses of a part under load.",
        "h_features": "What it does",
        "features": [
            ("Sketch", "Lines, arcs, conics and splines, with geometric constraints and "
             "dimensions solved as you draw. Trim, extend, fillet, offset, pattern, mirror, "
             "projection of existing edges."),
            ("Modeling", "Extrude, revolve, hole, edge blend, chamfer, shell, draft, rib, "
             "sweeps, Boolean operations, patterns and mirrors, several bodies, in an "
             "editable history that recomputes."),
            ("Direct modeling", "Move, offset, replace or delete faces and resize blends on "
             "a body without history, such as an imported STEP part."),
            ("Surfaces", "Through curves, curve mesh, ruled, bridge, fill, face blend, "
             "thicken, with curvature and reflection analysis."),
            ("Assemblies", "Components, constraints, patterns and mirrors, exploded views, "
             "design in context, interference and clearance."),
            ("Drafting", "Sheets with frames and title blocks, projected, section, detail "
             "and broken views, dimensions, GD&T, hole tables, parts lists and balloons. "
             "PDF, SVG and DXF export."),
            ("3D annotations", "Dimensions, feature control frames, datums and notes placed "
             "on the model."),
            ("Sheet metal", "Tabs, flanges, bends, corners and the flat pattern."),
            ("Simulation", "Linear static, modal and thermal analysis of parts and "
             "assemblies, meshed and solved on your machine."),
            ("Rendering", "Studio display with materials, environments and ground "
             "shadow, ray traced images and turntable movies."),
            ("Journals", "Record what you do as a JavaScript or Python journal, edit it "
             "and replay it, on one part or on a batch."),
            ("Files", "STEP, IGES, STL, 3MF and DXF. A native format with one file per "
             "part, autosave, and parts in millimetres or inches."),
        ],
        "h_principles": "Principles",
        "principles": [
            ("Yours", "It runs on your computer. No account, no telemetry, no network "
             "access while you work."),
            ("Free software", "AGPL-3.0-or-later. Anyone may use, study, change and share "
             "it, and a changed version that is distributed stays free."),
            ("Familiar", "Ribbon, navigators, selection filters and dialogs follow the "
             "habits of the professional modellers, so that an experienced designer is "
             "at home on the first day."),
            ("Measured", "A geometric operation is accepted on measures: volume, area, "
             "faces, edges and validity, on test parts and on public STEP collections."),
        ],
        "h_made": "How it is made",
        "made": [
            "I am emon, a mechanical designer, and I build Monge3D on my own. The geometry "
            "kernel is Open CASCADE; the engine is written in C++, the interface with "
            "React and Three.js.",
            "The code is written by an AI coding assistant. I decide what the "
            "software does and how it behaves, and I try it on real parts. Every change "
            "is merged with its tests and a replay of the visual scenarios of the whole "
            "interface.",
            "The project is young, so you will find rough edges. Report them on the forge: "
            "you can sign in with a Codeberg, GitHub or GitLab account.",
        ],
        "h_download": "Download",
        "download_lead": "Each release comes as a Windows installer, a package for "
        "Debian and Ubuntu with its apt repository, and a server image to use Monge3D from a "
        "browser on your own server, with the source code they were built from.",
        "download_all": "All releases",
        "download_issues": "Report a problem",
        "footer_licence": "Free software under AGPL-3.0-or-later.",
        "footer_site": "This site sets no cookie and loads nothing from another host.",
        "footer_name": "Named after Gaspard Monge, who founded descriptive geometry.",
        "footer_kofi": "Find Monge3D useful? You can support it on Ko-fi.",
        "holding": "The first public release is being prepared.",
        "e404": "This page does not exist.",
        "home": "Back to the home page",
    },
    "fr": {
        "lang_name": "Français",
        "title": "Monge3D : CAO mécanique paramétrique libre",
        "description": "Monge3D est un modeleur de CAO paramétrique libre pour les pièces "
        "mécaniques, les assemblages et les plans, avec l'ergonomie des outils "
        "professionnels. Local, hors ligne, AGPL.",
        "tagline": "CAO mécanique paramétrique libre",
        "lead": "Pièces, assemblages et plans, avec les habitudes de travail des "
        "modeleurs professionnels. Sur votre machine, hors ligne, et libre pour de bon.",
        "cta_download": "Télécharger",
        "cta_source": "Code source",
        "cta_kofi": "Soutenir sur Ko-fi",
        "platforms": "Windows, Debian et Ubuntu, et votre propre serveur",
        "nav_features": "Fonctions",
        "nav_principles": "Principes",
        "nav_made": "Fabrication",
        "nav_download": "Télécharger",
        "nav_home": "Accueil",
        "nav_help": "Aide",
        "nav_install": "Installer",
        "docs_suffix": "Aide de Monge3D",
        "docs_all": "Toutes les pages d'aide",
        "docs_related": "Pages liées",
        "docs_untranslated": "Cette page n'est pas encore traduite.",
        "h_shots": "Aperçu",
        "shot_modeling": "Modélisation : historique, esquisses, fonctions et modification "
        "directe sur un même ruban.",
        "shot_drawing": "Mise en plan : feuilles, vues, cotes et tolérances géométriques.",
        "shot_assembly": "Assemblages : des composants positionnés par des contraintes.",
        "shot_simulation": "Simulation : les contraintes d'une pièce sous charge.",
        "h_features": "Ce qu'il fait",
        "features": [
            ("Esquisse", "Lignes, arcs, coniques et splines, avec des contraintes "
             "géométriques et des cotes résolues pendant le tracé. Ajuster, prolonger, "
             "raccorder, décaler, répéter, symétriser, projeter des arêtes existantes."),
            ("Modélisation", "Extrusion, révolution, trou, congé, chanfrein, coque, "
             "dépouille, nervure, balayages, opérations booléennes, répétitions et "
             "symétries, plusieurs corps, dans un historique modifiable qui se recalcule."),
            ("Modification directe", "Déplacer, décaler, remplacer ou supprimer des faces "
             "et redimensionner des congés sur un corps sans historique, comme une pièce "
             "STEP importée."),
            ("Surfaces", "Surfaces par courbes, par réseau de courbes, réglées, de "
             "raccordement, de remplissage, congé de faces, épaississement, avec analyse "
             "de courbure et de reflets."),
            ("Assemblages", "Composants, contraintes, répétitions et symétries, vues "
             "éclatées, conception en contexte, interférences et jeux."),
            ("Mise en plan", "Feuilles avec cadre et cartouche, vues projetées, coupes, "
             "détails et vues interrompues, cotes, tolérances géométriques, tableaux de "
             "perçages, nomenclatures et repères. Export PDF, SVG et DXF."),
            ("Annotations 3D", "Cotes, tolérances géométriques, références et notes "
             "posées sur le modèle."),
            ("Tôlerie", "Languettes, bords tombés, plis, coins et mise à plat."),
            ("Simulation", "Analyse statique linéaire, modale et thermique de pièces et "
             "d'assemblages, maillés et calculés sur votre machine."),
            ("Rendu", "Affichage studio avec matériaux, environnements et ombre au "
             "sol, images en lancer de rayons et films sur plateau tournant."),
            ("Journaux", "Enregistrer ce que l'on fait dans un journal JavaScript ou "
             "Python, le modifier et le rejouer, sur une pièce ou sur un lot."),
            ("Fichiers", "STEP, IGES, STL, 3MF et DXF. Un format natif à un fichier par "
             "pièce, l'enregistrement automatique, et des pièces en millimètres ou en "
             "pouces."),
        ],
        "h_principles": "Principes",
        "principles": [
            ("À vous", "Il tourne sur votre ordinateur. Pas de compte, pas de télémétrie, "
             "aucun accès au réseau pendant le travail."),
            ("Logiciel libre", "AGPL-3.0-or-later. Chacun peut l'utiliser, l'étudier, le "
             "modifier et le partager, et une version modifiée qui est distribuée reste "
             "libre."),
            ("Familier", "Ruban, navigateurs, filtres de sélection et boîtes de dialogue "
             "suivent les habitudes des modeleurs professionnels : un concepteur "
             "expérimenté s'y retrouve dès le premier jour."),
            ("Mesuré", "Une opération géométrique est acceptée sur des mesures : volume, "
             "aire, faces, arêtes et validité, sur des pièces d'essai et sur des "
             "collections publiques de fichiers STEP."),
        ],
        "h_made": "Comment il est fait",
        "made": [
            "Je suis emon, conceptrice mécanique, et je développe Monge3D seule. Le noyau "
            "géométrique est Open CASCADE ; le moteur est écrit en C++, l'interface avec "
            "React et Three.js.",
            "Le code est écrit par un assistant de programmation par IA. Je "
            "décide de ce que fait le logiciel et de son comportement, et je l'essaie sur "
            "de vraies pièces. Chaque changement est fusionné avec ses tests, après avoir "
            "rejoué les scénarios visuels de toute l'interface.",
            "Le projet est jeune : vous y trouverez des défauts. Signalez-les sur la forge : "
            "un compte Codeberg, GitHub ou GitLab suffit pour s'y connecter.",
        ],
        "h_download": "Télécharger",
        "download_lead": "Chaque version comprend un installeur Windows, un paquet "
        "pour Debian et Ubuntu avec son dépôt apt, et une image serveur pour utiliser Monge3D "
        "depuis un navigateur sur votre propre serveur, avec le code source dont ils sont issus.",
        "download_all": "Toutes les versions",
        "download_issues": "Signaler un problème",
        "footer_licence": "Logiciel libre sous AGPL-3.0-or-later.",
        "footer_site": "Ce site ne pose aucun cookie et ne charge rien d'un autre hôte.",
        "footer_name": "Nommé d'après Gaspard Monge, fondateur de la géométrie descriptive.",
        "footer_kofi": "Monge3D vous est utile\u00a0? Vous pouvez le soutenir sur Ko-fi.",
        "holding": "La première version publique est en préparation.",
        "e404": "Cette page n'existe pas.",
        "home": "Retour à l'accueil",
    },
}

PREFIX = {"en": "/", "fr": "/fr/"}


def esc(text):
    return html.escape(text, quote=True)


def head(lang, t, path, indexable=True, title=None, description=None, alternates=None, canonical=None):
    title = title or t["title"]
    description = description or t["description"]
    alternates = alternates or {other: PREFIX[other] for other in TEXT}
    canonical = canonical or path
    links = "".join(
        f'<link rel="alternate" hreflang="{other}" href="{ORIGIN}{target}">\n'
        for other, target in alternates.items()
    )
    default = alternates.get("en", canonical)
    robots = "" if indexable else '<meta name="robots" content="noindex">\n'
    return f"""<!doctype html>
<html lang="{lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{esc(title)}</title>
<meta name="description" content="{esc(description)}">
{robots}<link rel="canonical" href="{ORIGIN}{canonical}">
{links}<link rel="alternate" hreflang="x-default" href="{ORIGIN}{default}">
<meta property="og:title" content="{esc(title)}">
<meta property="og:description" content="{esc(description)}">
<meta property="og:type" content="website">
<meta property="og:url" content="{ORIGIN}{path}">
<meta property="og:image" content="{ORIGIN}/shots/modeling.png">
<link rel="icon" href="/logo.svg" type="image/svg+xml">
<link rel="stylesheet" href="/site.css">
</head>
"""


def language_switch(lang, targets=None):
    targets = targets or PREFIX
    links = []
    for other in TEXT:
        current = ' aria-current="true"' if other == lang else ""
        links.append(
            f'<a href="{targets[other]}" lang="{other}" hreflang="{other}"{current}>'
            f'{esc(TEXT[other]["lang_name"])}</a>'
        )
    return " ".join(links)


def brand(lang):
    return (
        f'<a class="brand" href="{PREFIX[lang]}"><img src="/logo.svg" width="36" height="36" alt="">'
        "<span>Monge3D</span></a>"
    )


def footer(lang, t, targets=None):
    return f"""<footer>
<p>{esc(t["footer_licence"])} {esc(t["footer_name"])}</p>
<p>{esc(t["footer_site"])}</p>
<p><a href="{LINKS["kofi"]}">{esc(t["footer_kofi"])}</a></p>
<p class="langs">{language_switch(lang, targets)}</p>
</footer>
"""


def page(lang):
    t = TEXT[lang]
    shots = "\n".join(
        f'<figure><img src="/shots/{name}" width="1440" height="900" loading="lazy" '
        f'alt="{esc(t[key])}"><figcaption>{esc(t[key])}</figcaption></figure>'
        for name, key in SHOTS[1:]
    )
    features = "\n".join(
        f"<div><dt>{esc(name)}</dt><dd>{esc(text)}</dd></div>" for name, text in t["features"]
    )
    principles = "\n".join(
        f"<div><dt>{esc(name)}</dt><dd>{esc(text)}</dd></div>" for name, text in t["principles"]
    )
    made = "\n".join(f"<p>{esc(text)}</p>" for text in t["made"])
    hero_shot, hero_key = SHOTS[0]
    return f"""{head(lang, t, PREFIX[lang])}<body>
<header>
{brand(lang)}
<nav>
<a href="#features">{esc(t["nav_features"])}</a>
<a href="#principles">{esc(t["nav_principles"])}</a>
<a href="#made">{esc(t["nav_made"])}</a>
<a href="#download">{esc(t["nav_download"])}</a>
<a href="{PREFIX[lang]}install/">{esc(t["nav_install"])}</a>
<a href="{PREFIX[lang]}docs/">{esc(t["nav_help"])}</a>
</nav>
</header>
<main>
<section class="hero">
<h1>{esc(t["tagline"])}</h1>
<p class="lead">{esc(t["lead"])}</p>
<p class="actions">
<a class="primary" href="{LINKS["download"]}">{esc(t["cta_download"])}</a>
<a class="secondary" href="{LINKS["source"]}">{esc(t["cta_source"])}</a>
<a class="kofi" href="{LINKS["kofi"]}"><span aria-hidden="true">☕</span> {esc(t["cta_kofi"])}</a>
</p>
<p class="note">{esc(t["platforms"])}</p>
<figure class="frame"><img src="/shots/{hero_shot}" width="1440" height="900"
 alt="{esc(t[hero_key])}"><figcaption>{esc(t[hero_key])}</figcaption></figure>
</section>
<section id="features">
<h2>{esc(t["h_features"])}</h2>
<dl class="grid">
{features}
</dl>
</section>
<section id="shots">
<h2>{esc(t["h_shots"])}</h2>
<div class="shots">
{shots}
</div>
</section>
<section id="principles">
<h2>{esc(t["h_principles"])}</h2>
<dl class="grid four">
{principles}
</dl>
</section>
<section id="made" class="prose">
<h2>{esc(t["h_made"])}</h2>
{made}
</section>
<section id="download" class="prose">
<h2>{esc(t["h_download"])}</h2>
<p>{esc(t["download_lead"])}</p>
<p class="actions">
<a class="primary" href="{LINKS["download"]}">{esc(t["cta_download"])}</a>
<a class="secondary" href="{PREFIX[lang]}install/">{esc(t["nav_install"])}</a>
<a class="secondary" href="{LINKS["releases"]}">{esc(t["download_all"])}</a>
<a class="secondary" href="{LINKS["issues"]}">{esc(t["download_issues"])}</a>
<a class="kofi" href="{LINKS["kofi"]}"><span aria-hidden="true">☕</span> {esc(t["cta_kofi"])}</a>
</p>
</section>
</main>
{footer(lang, t)}</body>
</html>
"""


def small_page(lang, message_key, path, link_home):
    t = TEXT[lang]
    home = f'<p><a href="{PREFIX[lang]}">{esc(t["home"])}</a></p>' if link_home else ""
    return f"""{head(lang, t, path, indexable=not link_home)}<body class="small">
<main>
<img src="/logo.svg" width="96" height="96" alt="">
<h1>Monge3D</h1>
<p class="lead">{esc(t["tagline"])}</p>
<p>{esc(t[message_key])}</p>
{home}</main>
</body>
</html>
"""


def holding_page():
    en, fr = TEXT["en"], TEXT["fr"]
    return f"""{head("en", en, "/")}<body class="small">
<main>
<img src="/logo.svg" width="96" height="96" alt="">
<h1>Monge3D</h1>
<p class="lead">{esc(en["tagline"])}</p>
<p>{esc(en["holding"])}</p>
<p class="lead" lang="fr">{esc(fr["tagline"])}</p>
<p lang="fr">{esc(fr["holding"])}</p>
</main>
</body>
</html>
"""


# ---- Help pages: docs/help converted to /docs/ and /fr/docs/ ----


class HelpError(Exception):
    pass


def anchor_of(text):
    """Same rule as `anchorOf` in ui/src/help/markdown.ts, so a link means the same in both."""
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")


def plain_text(markup):
    text = re.sub(r"!\[([^\]]*)\]\([^)]*\)", r"\1", markup)
    text = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", text)
    return re.sub(r"[`*]", "", text)


LIST_ITEM = re.compile(r"^( *)([-*]|\d+[.)])\s+(.*)$")
TABLE_DELIMITER = re.compile(r"^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$")


class HelpPage:
    """One help page in one language, converted to HTML.

    The subset is what the pages use: headings, paragraphs, bullet and numbered lists
    (nested by indentation), tables, fenced code, pictures alone in a paragraph, and inline
    code, bold, italic, links and pictures. Anything else raises `HelpError`.
    """

    def __init__(self, page_id, source, lang, translated):
        self.id = page_id
        self.lang = lang
        self.translated = translated
        self.source = source
        self.meta, body = front_matter(source.read_text(encoding="utf-8"), source)
        self.anchors = set()
        self.anchor_order = []  # in page order, to match a heading with its translation
        self.links = []  # (target page id, fragment), checked once every page exists
        self.images = []  # paths under docs/help
        self.title = ""
        self.summary = ""
        self.body = self.blocks(body.split("\n"))
        if not self.title:
            raise HelpError(f"{source}: no level 1 heading")

    def fail(self, message, line=""):
        raise HelpError(f"{self.source}: {message}: {line!r}")

    def anchor(self, text):
        base = anchor_of(text)
        name, n = base, 1
        while name in self.anchors:
            n += 1
            name = f"{base}-{n}"
        self.anchors.add(name)
        self.anchor_order.append(name)
        return name

    def inline(self, text):
        out = []
        plain = []

        def flush():
            if plain:
                chunk = "".join(plain)
                if re.search(r"\*\*|`|\]\(|!\[|\]\[", chunk):
                    self.fail("markup left open", chunk)
                out.append(esc(chunk))
                plain.clear()

        i = 0
        while i < len(text):
            rest = text[i:]
            found = None
            if m := re.match(r"!\[([^\]]*)\]\(([^)\s]+)\)", rest):
                found = self.image(m.group(1), m.group(2))
            elif m := re.match(r"\[([^\]]+)\]\(([^)\s]+)\)", rest):
                href = self.link(m.group(2))
                found = f'<a href="{esc(href)}">{self.inline(m.group(1))}</a>' if href else self.inline(m.group(1))
            elif m := re.match(r"`([^`]+)`", rest):
                found = f"<code>{esc(m.group(1))}</code>"
            elif m := re.match(r"\*\*(.+?)\*\*", rest):
                found = f"<strong>{self.inline(m.group(1))}</strong>"
            elif m := re.match(r"\*([^*\s][^*]*?)\*", rest):
                found = f"<em>{self.inline(m.group(1))}</em>"
            if found:
                flush()
                out.append(found)
                i += len(m.group(0))
            else:
                plain.append(text[i])
                i += 1
        flush()
        return "".join(out)

    def link(self, href):
        if re.match(r"[a-z]+:", href, re.I) or href.startswith("/"):
            self.fail("link that leaves the help", href)
        path, _, fragment = href.partition("#")
        target = resolve(self.id, path) if path else self.id
        if target in GENERATED_PAGES:
            return None
        self.links.append((target, fragment))
        return docs_path(self.lang, target) + (f"#{fragment}" if fragment else "")

    def image(self, alt, src):
        found = None
        for base in (HELP, self.source.parent):
            candidate = (base / src).resolve()
            if candidate.is_file() and HELP in candidate.parents:
                found = candidate.relative_to(HELP)
                break
        if found is None:
            self.fail("picture not found", src)
        if self.lang != "en":
            translated = found.with_suffix(f".{self.lang}{found.suffix}")
            if (HELP / translated).is_file():
                found = translated
        self.images.append(found.as_posix())
        width, height = png_size(HELP / found)
        return (
            f'<img src="/docs/{found.as_posix()}" width="{width}" height="{height}" '
            f'loading="lazy" alt="{esc(alt)}">'
        )

    def blocks(self, lines):
        out = []
        i = 0
        while i < len(lines):
            line = lines[i]
            if line.strip() == "":
                i += 1
                continue
            if "\t" in line:
                self.fail("tab character", line)
            if m := re.match(r"^```\s*([\w-]*)\s*$", line):
                code = []
                i += 1
                while i < len(lines) and not re.match(r"^```\s*$", lines[i]):
                    code.append(lines[i])
                    i += 1
                if i >= len(lines):
                    self.fail("code block never closed", line)
                i += 1
                cls = f' class="language-{m.group(1)}"' if m.group(1) else ""
                out.append(f"<pre><code{cls}>{esc(chr(10).join(code))}</code></pre>")
                continue
            if m := re.match(r"^(#{1,6})\s+(.*?)\s*#*\s*$", line):
                level, text = len(m.group(1)), m.group(2)
                if level == 1:
                    if self.title:
                        self.fail("second level 1 heading", line)
                    self.title = plain_text(text)
                    out.append(f"<h1>{self.inline(text)}</h1>")
                else:
                    out.append(f'<h{level} id="{self.anchor(text)}">{self.inline(text)}</h{level}>')
                i += 1
                continue
            if re.match(r"^\s*(-{3,}|\*{3,}|_{3,})\s*$", line):
                self.fail("thematic break", line)
            if re.match(r"^\s*(>|<[a-zA-Z/!])", line):
                self.fail("quote or raw HTML", line)
            if "|" in line and i + 1 < len(lines) and TABLE_DELIMITER.match(lines[i + 1]):
                head_cells = split_cells(line)
                rows = []
                i += 2
                while i < len(lines) and "|" in lines[i] and lines[i].strip():
                    rows.append(split_cells(lines[i]))
                    i += 1
                for row in rows:
                    if len(row) != len(head_cells):
                        self.fail("table row of another width", "|".join(row))
                th = "".join(f"<th>{self.inline(c)}</th>" for c in head_cells)
                tr = "".join(
                    "<tr>" + "".join(f"<td>{self.inline(c)}</td>" for c in row) + "</tr>\n"
                    for row in rows
                )
                out.append(
                    f'<div class="table"><table>\n<thead><tr>{th}</tr></thead>\n<tbody>\n{tr}</tbody>\n</table></div>'
                )
                continue
            if LIST_ITEM.match(line):
                block = []
                while i < len(lines) and lines[i].strip():
                    block.append(lines[i])
                    i += 1
                out.append(self.list_html(block))
                continue
            paragraph = []
            while (
                i < len(lines)
                and lines[i].strip()
                and not re.match(r"^#{1,6}\s", lines[i])
                and not LIST_ITEM.match(lines[i])
                and not lines[i].startswith("```")
            ):
                paragraph.append(lines[i].strip())
                i += 1
            text = " ".join(paragraph)
            if not self.summary and not text.startswith("!["):
                self.summary = plain_text(text)
            alone = re.fullmatch(r"!\[([^\]]*)\]\([^)\s]+\)", text)
            if alone:
                out.append(f"<figure>{self.inline(text)}<figcaption>{esc(alone.group(1))}</figcaption></figure>")
            else:
                out.append(f"<p>{self.inline(text)}</p>")
        return "\n".join(out)

    def list_html(self, lines):
        """Nested lists by indentation; an indented line that is no item continues the previous one."""
        items = []  # [indent, ordered, text]
        for line in lines:
            m = LIST_ITEM.match(line)
            if m:
                items.append([len(m.group(1)), m.group(2)[0].isdigit(), m.group(3)])
            elif line.startswith(" ") and items:
                items[-1][2] += " " + line.strip()
            else:
                self.fail("text glued to a list", line)

        def build(pos, indent):
            ordered = items[pos][1]
            tag = "ol" if ordered else "ul"
            out = [f"<{tag}>"]
            while pos < len(items) and items[pos][0] == indent and items[pos][1] == ordered:
                text = self.inline(items[pos][2])
                pos += 1
                child = ""
                if pos < len(items) and items[pos][0] > indent:
                    child, pos = build(pos, items[pos][0])
                out.append(f"<li>{text}{child}</li>")
            out.append(f"</{tag}>")
            return "\n".join(out), pos

        pos = 0
        out = []
        while pos < len(items):
            before = pos
            chunk, pos = build(pos, items[pos][0])
            if pos == before:
                self.fail("list indented out of step", items[pos][2])
            out.append(chunk)
        return "\n".join(out)


def split_cells(row):
    return [cell.strip() for cell in re.sub(r"^\||\|$", "", row.strip()).split("|")]


def front_matter(text, source):
    m = re.match(r"^---\n(.*?)\n---\n?", text, re.S)
    if not m:
        raise HelpError(f"{source}: no front matter")
    meta = {"title": "", "commands": [], "related": []}
    for line in m.group(1).split("\n"):
        pair = re.match(r"^(\w+):\s*(.*)$", line)
        if not pair:
            raise HelpError(f"{source}: front matter line {line!r}")
        key, value = pair.groups()
        items = [v.strip() for v in value.strip().strip("[]").split(",") if v.strip()]
        if key == "title":
            meta["title"] = value.strip()
        elif key in ("command", "commands"):
            meta["commands"] = items
        elif key == "related":
            meta["related"] = items
        else:
            raise HelpError(f"{source}: unknown front matter key {key!r}")
    return meta, text[m.end():]


def resolve(from_id, path):
    """The id of the page a relative `.md` link names, from the page `from_id`."""
    parts = [p for p in from_id.split("/") if p]
    if (HELP / f"{from_id}.md").is_file():
        parts.pop()
    for part in path.removesuffix(".md").split("/"):
        if part == "..":
            parts.pop()
        elif part not in (".", ""):
            parts.append(part)
    target = "/".join(parts)
    return "" if target == "index" else target.removesuffix("/index")


def png_size(path):
    data = path.read_bytes()[:24]
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        raise HelpError(f"{path}: not a PNG")
    return struct.unpack(">II", data[16:24])


def help_sources():
    """Page id to {language: file}; the English file is `<path>.md`, a translation `<path>.<lang>.md`."""
    pages = {}
    for source in sorted(HELP.rglob("*.md")):
        if source == HELP / "STYLE.md":  # the writers' guide, not a page
            continue
        relative = source.relative_to(HELP).as_posix().removesuffix(".md")
        lang = "en"
        m = re.fullmatch(r"(.+)\.([a-z]{2})", relative)
        if m:
            relative, lang = m.groups()
            if lang not in TEXT:
                raise HelpError(f"{source}: no site language {lang!r}")
        page_id = "" if relative == "index" else relative.removesuffix("/index")
        pages.setdefault(page_id, {})[lang] = source
    for page_id, files in pages.items():
        if "en" not in files:
            raise HelpError(f"help page {page_id!r} has a translation and no English page")
    return pages


def docs_path(lang, page_id):
    return f"{PREFIX[lang]}docs/{page_id}{'/' if page_id else ''}"


def related_target(name, page, english):
    """A `related` entry names a command id, or failing that a page beside this one, or anywhere by file name."""
    for page in english.values():
        if name in page.meta["commands"]:
            return page.id
    folder = "/".join(page.id.split("/")[:-1]) if "/" in page.id else page.id if (HELP / page.id).is_dir() else ""
    beside = folder if name == "index" else f"{folder}/{name}".lstrip("/")
    if beside in english and beside != page.id:
        return beside
    for other in english.values():
        if other.id.split("/")[-1] == name:
            return other.id
    if any(name == generated.split("/")[-1] for generated in GENERATED_PAGES):
        return None
    raise HelpError(f"related page {name!r} matches no command and no page")


def docs_page(lang, page, built):
    t = TEXT[lang]
    others = {other: docs_path(other, page.id) for other in TEXT}
    title = f"{page.title}: {t['docs_suffix']}" if page.id else t["docs_suffix"]
    description = page.summary if len(page.summary) <= 160 else page.summary[:157] + "..."
    if page.translated:
        alternates = {l: others[l] for l in TEXT if l == "en" or built[l][page.id].translated}
        canonical = others[lang]
    else:
        canonical = others["en"]
        alternates = {"en": canonical}
    related = "".join(
        f'<li><a href="{docs_path(lang, target)}">{esc(built[lang][target].title)}</a></li>'
        for target in (related_target(name, page, built["en"]) for name in page.meta["related"])
        if target
    )
    related_html = (
        f'<section class="related"><h2>{esc(t["docs_related"])}</h2>'
        f"<ul>{related}</ul></section>\n"
        if related
        else ""
    )
    crumb = f'<p class="crumb"><a href="{docs_path(lang, "")}">{esc(t["docs_all"])}</a></p>\n' if page.id else ""
    note = (
        ""
        if page.translated or lang == "en"
        else f'<p class="note">{esc(t["docs_untranslated"])}</p>\n'
    )
    return f"""{head(lang, t, others[lang], title=title, description=description, alternates=alternates, canonical=canonical)}<body>
<header>
{brand(lang)}
<nav>
<a href="{PREFIX[lang]}">{esc(t["nav_home"])}</a>
<a href="{docs_path(lang, "")}" aria-current="page">{esc(t["nav_help"])}</a>
<a href="{LINKS["download"]}">{esc(t["nav_download"])}</a>
</nav>
</header>
<main>
<article class="doc" lang="{page.lang}">
{crumb}{note}{page.body}
{related_html}</article>
</main>
{footer(lang, t, others)}</body>
</html>
"""


def translated_anchor(page, target, fragment, english, translation):
    """Links name the English heading; a translated page has the same headings in the same order,
    so the heading at the same place is the one meant. The link in `page.body` is rewritten."""
    if fragment not in english.anchors:
        return fragment
    if len(english.anchor_order) != len(translation.anchor_order):
        raise HelpError(
            f"{translation.source}: {len(translation.anchor_order)} headings where {english.source} has "
            f"{len(english.anchor_order)}, so the link #{fragment} of {page.source} cannot be matched"
        )
    mapped = translation.anchor_order[english.anchor_order.index(fragment)]
    old = f'href="{esc(docs_path(page.lang, target))}#{fragment}"'
    if old not in page.body:
        raise HelpError(f"{page.source}: link {old} not found in the page")
    page.body = page.body.replace(old, f'href="{esc(docs_path(page.lang, target))}#{mapped}"')
    return mapped


def build_docs():
    """Writes every help page and the pictures they use; returns the paths for the sitemap."""
    sources = help_sources()
    built = {lang: {} for lang in TEXT}
    for page_id, files in sources.items():
        for lang in TEXT:
            built[lang][page_id] = HelpPage(page_id, files.get(lang, files["en"]), lang, lang in files)
    for lang, pages in built.items():
        for page in pages.values():
            for i, (target, fragment) in enumerate(page.links):
                if target not in pages:
                    raise HelpError(f"{page.source}: link to the missing page {target!r}")
                if fragment and fragment not in pages[target].anchors and lang != "en":
                    page.links[i] = (target, translated_anchor(page, target, fragment, built["en"][target], pages[target]))
                    fragment = page.links[i][1]
                if fragment and fragment not in pages[target].anchors:
                    raise HelpError(f"{page.source}: {target!r} has no heading {fragment!r}")
    for name in sorted({n for pages in built.values() for page in pages.values() for n in page.images}):
        target = OUT / "docs" / name
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy(HELP / name, target)
    sitemap = []
    for page_id in sources:
        for lang in TEXT:
            page = built[lang][page_id]
            path = docs_path(lang, page_id)
            write(f"{path.strip('/')}/index.html", docs_page(lang, page, built))
            if page.translated:
                sitemap.append(path)
    print(f"help pages: {len(sources)} in English, {sum(1 for l in built['fr'].values() if l.translated)} translated into French")
    return sitemap


# The install pages are docs/INSTALL.md and docs/SELF-HOSTING.md, in English only: the same
# converter as the help, with links to other hosts allowed.
INSTALL_PAGES = {"": REPO / "docs" / "INSTALL.md", "server": REPO / "docs" / "SELF-HOSTING.md"}
INSTALL_LINKS = {"SELF-HOSTING.md": "server", "INSTALL.md": ""}


def install_path(lang, page_id):
    return f"{PREFIX[lang]}install/" + (f"{page_id}/" if page_id else "")


class InstallPage(HelpPage):
    def __init__(self, page_id, source, lang):
        text = re.sub(r"<(https://[^>\s]+)>", r"[\1](\1)", source.read_text(encoding="utf-8"))
        staged = OUT.parent / f".install-{lang}-{page_id or 'index'}.md"
        staged.write_text(f"---\ntitle: {page_id}\n---\n{text}", encoding="utf-8")
        try:
            super().__init__(page_id, staged, lang, lang == "en")
        finally:
            staged.unlink()
        self.source = source

    def link(self, href):
        if href.startswith("https://"):
            return href
        path, _, fragment = href.partition("#")
        if path not in INSTALL_LINKS:
            self.fail("link to a page that is not an install page", href)
        return install_path(self.lang, INSTALL_LINKS[path]) + (f"#{fragment}" if fragment else "")

    def image(self, alt, src):
        self.fail("picture in an install page", src)


def install_page(lang, page):
    t = TEXT[lang]
    others = {other: install_path(other, page.id) for other in TEXT}
    note = "" if lang == "en" else f'<p class="note">{esc(t["docs_untranslated"])}</p>\n'
    return f"""{head(lang, t, others[lang], title=f"{page.title}: Monge3D", description=page.summary[:160], alternates={"en": others["en"]}, canonical=others["en"])}<body>
<header>
{brand(lang)}
<nav>
<a href="{PREFIX[lang]}">{esc(t["nav_home"])}</a>
<a href="{install_path(lang, "")}" aria-current="page">{esc(t["nav_install"])}</a>
<a href="{docs_path(lang, "")}">{esc(t["nav_help"])}</a>
<a href="{LINKS["download"]}">{esc(t["nav_download"])}</a>
</nav>
</header>
<main>
<article class="doc" lang="en">
{note}{page.body}
</article>
</main>
{footer(lang, t, others)}</body>
</html>
"""


def build_install():
    """Writes the install pages; returns the English paths for the sitemap."""
    for page_id, source in INSTALL_PAGES.items():
        for lang in TEXT:
            write(f"{install_path(lang, page_id).strip('/')}/index.html", install_page(lang, InstallPage(page_id, source, lang)))
    return [install_path("en", page_id) for page_id in INSTALL_PAGES]


def check_links():
    """Every absolute link and picture of the built site must resolve to a built file."""
    redirected = {path for path in LINKS.values() if path.startswith("/")}
    for page in sorted(OUT.rglob("*.html")):
        for target in re.findall(r'(?:href|src)="(/[^"#]*)', page.read_text(encoding="utf-8")):
            if target in redirected:
                continue
            path = OUT / target.lstrip("/")
            if target.endswith("/"):
                path = path / "index.html"
            if not path.is_file():
                raise HelpError(f"{page.relative_to(OUT)}: dead link {target}")


def write(relative, content):
    target = OUT / relative
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(content, encoding="utf-8")


def main():
    holding = "--holding" in sys.argv[1:]
    if OUT.exists():
        shutil.rmtree(OUT)
    OUT.mkdir()

    shutil.copy(SITE / "site.css", OUT / "site.css")
    shutil.copy(REPO / "packaging" / "linux" / "monge3d.svg", OUT / "logo.svg")
    (OUT / "fonts").mkdir()
    for name in FONTS:
        shutil.copy(REPO / "ui" / "public" / "fonts" / name, OUT / "fonts" / name)

    if holding:
        write("index.html", holding_page())
        write("404.html", holding_page())
        write("robots.txt", "User-agent: *\nAllow: /\n")
        return

    (OUT / "shots").mkdir()
    for name, _ in SHOTS:
        shutil.copy(SITE / "shots" / name, OUT / "shots" / name)
    for lang in TEXT:
        write(f"{PREFIX[lang].strip('/')}/index.html".lstrip("/"), page(lang))
    write("404.html", small_page("en", "e404", "/404.html", link_home=True))
    write("robots.txt", f"User-agent: *\nAllow: /\nSitemap: {ORIGIN}/sitemap.xml\n")
    paths = [PREFIX[lang] for lang in TEXT] + build_install() + build_docs()
    urls = "".join(f"<url><loc>{ORIGIN}{path}</loc></url>" for path in paths)
    write(
        "sitemap.xml",
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        f'<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">{urls}</urlset>\n',
    )
    check_links()


if __name__ == "__main__":
    main()
