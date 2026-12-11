---
title: Monge3D as an MCP server
related: [index, api, python]
---

# Monge3D as an MCP server

The installed program serves its tools to a language model client over the Model Context Protocol, on its standard input and output.

![The Journal Editor after a recording](shots/journal/recorded.png)

## Without a window

`Monge3D --mcp [part files...]`

The parts open in no window, the first one current; with none, the server starts on a new empty part. No file but those named here is ever written.

## On the open window

`Monge3D --mcp --attach`

The tools act on the part displayed in the window already open, under the same user. The link is local to the computer: a Unix socket or a Windows named pipe.

## Register it in a client

Give the client the program and its arguments as a stdio server. On Linux:

`claude mcp add monge3d -- monge3d --mcp /home/me/parts/bracket.mprt`

On Windows, where the program is installed for the current user:

`claude mcp add monge3d -- "%LOCALAPPDATA%\Programs\Monge3D\Monge3D.exe" --mcp --attach`

From WSL, with the program installed on Windows, a client of the Linux side reaches the window through the Windows path of the program (`<user>` being the Windows user):

`claude mcp add monge3d -- /mnt/c/Users/<user>/AppData/Local/Programs/Monge3D/Monge3D.exe --mcp --attach`

A part file named from WSL is read by the Windows program: when the client starts in the Linux files, a relative or absolute Linux path is opened through `\\wsl.localhost\...`; otherwise give the Windows path of the file (`C:\...`).

In a client configured by a JSON file:

```json
{ "mcpServers": { "monge3d": { "command": "monge3d", "args": ["--mcp", "--attach"] } } }
```
