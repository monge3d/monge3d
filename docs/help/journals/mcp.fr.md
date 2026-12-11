---
title: Monge3D as an MCP server
related: [index, api, python]
---

# Monge3D en serveur MCP

Le programme installé fournit ses outils à un client de modèle de langage par le Model Context Protocol, sur son entrée et sa sortie standard.

![L'Éditeur de journal après un enregistrement](shots/journal/recorded.png)

## Sans fenêtre

`Monge3D --mcp [part files...]`

Les pièces s'ouvrent sans fenêtre, la première étant courante ; sans pièce, le serveur démarre sur une nouvelle pièce vide. Aucun fichier n'est jamais écrit en dehors de ceux nommés ici.

## Sur la fenêtre ouverte

`Monge3D --mcp --attach`

Les outils agissent sur la pièce affichée dans la fenêtre déjà ouverte, sous le même utilisateur. La liaison reste locale à l'ordinateur : un socket Unix ou un tube nommé Windows.

## L'inscrire dans un client

Donnez au client le programme et ses arguments comme serveur stdio. Sous Linux :

`claude mcp add monge3d -- monge3d --mcp /home/me/parts/bracket.mprt`

Sous Windows, où le programme est installé pour l'utilisateur courant :

`claude mcp add monge3d -- "%LOCALAPPDATA%\Programs\Monge3D\Monge3D.exe" --mcp --attach`

Depuis WSL, avec le programme installé sous Windows, un client côté Linux atteint la fenêtre par le chemin Windows du programme (`<user>` étant l'utilisateur Windows) :

`claude mcp add monge3d -- /mnt/c/Users/<user>/AppData/Local/Programs/Monge3D/Monge3D.exe --mcp --attach`

Un fichier de pièce nommé depuis WSL est lu par le programme Windows : quand le client démarre dans les fichiers Linux, un chemin Linux relatif ou absolu est ouvert par `\\wsl.localhost\...` ; sinon, donnez le chemin Windows du fichier (`C:\...`).

Dans un client configuré par un fichier JSON :

```json
{ "mcpServers": { "monge3d": { "command": "monge3d", "args": ["--mcp", "--attach"] } } }
```
