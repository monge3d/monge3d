# Website

The pages served at <https://monge3d.org>: one page in English at `/`, the same in French at `/fr/`. Static files, no script, nothing loaded from another host.

## Build

```bash
python3 site/build.py            # the full site, into site/_out
python3 site/build.py --holding  # one holding page, for the time before the first release
```

Python 3.10 or later, standard library only. The fonts and the logo are copied from `ui/public/fonts` and `packaging/linux`; the screenshots are the files of `site/shots`.

## Help pages

The same run publishes `docs/help` at `/docs/` and, per page, at `/fr/docs/`. A small Markdown converter in `build.py` covers exactly what the help pages use (headings, paragraphs, nested lists, tables, fenced code, pictures, bold, italic, inline code, links between pages) and stops the build on anything else, on a link to a missing page or heading, and on any dead internal link or picture of the built site. `docs/help/index.md` is the index page. Only the pictures the pages name are copied. A page with no `<path>.fr.md` appears under `/fr/docs/` in English, points its canonical link at the English page and stays out of the sitemap. Links name the English heading (`tab.md#flange`); in a translated page, which keeps the headings of the English one in the same order, the link goes to the heading at the same place. The two journal pages the app generates at its own build (`journals/api`, `journals/features`, decision 466) are not in `docs/help`: links to them show their text only. There is no search; the program's help has one.

## Text

Every sentence lives in `TEXT` in `build.py`, once per language. A page carries no version number and no date, so that nothing goes stale by itself. A feature is listed only when it works in the released program.

## Screenshots

`site/shots/*.png` are frames of the visual scenarios (`ui/dev/scenarios`), 1440 by 900, copied from `.logs/captures/<scenario>/` after a capture run. Which frame feeds which file:

| File | Scenario and frame |
| --- | --- |
| `modeling.png` | `modeling`, the edge blend preview |
| `drawing.png` | `drawinggdt` |
| `assembly.png` | `assemblyconstraints`, the concentric constraint |
| `simulation.png` | `simulation`, the banded stress on the deformed shape |

## Links that leave the site

The pages link to short paths; the web server redirects them (302, so that a target can change):

| Path | Target |
| --- | --- |
| `/download` | the latest release of the forge |
| `/releases` | every release |
| `/source` | the repository |
| `/issues` | the issue tracker |
| `/licence` | the `LICENSE` file |

## Serving

The web server needs: the redirects above, `404.html` as the error page, a long cache on `png`, `svg` and `woff2` only, and the header `Content-Security-Policy: default-src 'self'; script-src 'none'`.

## Install pages

`/install/` and `/install/server/` are `docs/INSTALL.md` and `docs/SELF-HOSTING.md`, converted like the help pages, in English only (`/fr/install/` shows the English text with a note). They may link to the forge directly.
