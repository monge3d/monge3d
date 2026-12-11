---
title: Assistant
command: assistant
related: [record, undo]
---

# Assistant

A chat with a language model that edits the displayed part through journal tools.

View tab > Window group. Installed program only.

![A turn of the Assistant, its journal unfolded](shots/assistant/turn.png)

## Settings

- **Endpoint**: pick a saved endpoint. **New** adds one, **Delete** removes it.
- **Name**, **Format** (OpenAI Compatible or Anthropic), **Address**, **Model** and **Key**. The key is never shown again.
- **Test** sends a short request and shows the latency.
- The badge reads **Local** (this computer or a private network) or **External**: the part is sent to that server.
- **Context**: **Send Selection** sends the selected faces, edges and vertices with each message. **Send Views as Images** lets the model render views as pictures. Both are on by default.
- **Limits**: **Tool Calls per Turn** stops a turn after that many tool calls. Default 20, at least 1.

## Switching models

Click the badge in the panel header to pick another endpoint or model for the next message. The conversation goes on with the new model.

## A turn

Enter sends, Shift+Enter starts a new line. **Stop** ends the turn after the current tool call. Unfold a journal run to see what changed.

A turn is one undo step. **Undo Turn** undoes it if nothing was done after. **Edit** followed by a feature name opens a feature the turn created.
