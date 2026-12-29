# Automatio for Obsidian

[Automatio](https://automatio.ai) is an AI agent for automation, coding and research. You describe a job in plain words; the agent opens a browser, does research, writes and runs code, and brings back the finished result. This plugin puts that result in your notes.

![A finished answer with its sources in a note](images/desktop-3-result.png)

## What you need

- **An Automatio account is required.** An account is free and starts with 1,000 credits, with no card.
- **Full use needs payment.** Tasks and page reading use credits. When the free ones are used up, paid plans start at $18 a month ([pricing](https://automatio.ai/pricing)).
- Obsidian 1.13.4 or newer, on a computer or a phone.

## Set up

1. Sign in at [automatio.ai](https://automatio.ai) and open [Integrations, API Keys](https://automatio.ai/integrations?tab=api-keys).
2. Press **Generate Key**. Tick **Agent runs** for tasks and **Data tools** for reading pages, and copy the key.
3. In Obsidian, open **Settings, Automatio**, add the key next to **API key**, and press **Test the key**.

To limit what the plugin can spend, set **Max credits per job** and a **Spend budget** on the key.

## Commands

Open the command palette and type "Automatio".

| Command | What it does |
| --- | --- |
| Research a question into this note | Puts an answer with links to its sources at the cursor. Selected text becomes the question. |
| Research a question into a new note | The same, in a note of its own. |
| Read a web page into a new note | Saves the main text of a page as Markdown, with its address in the properties. |
| Run a task with the selected text | Sends the selected text with your instructions, for example "Make a table of these". The result goes below the text, and your text stays as it is. |
| Insert the result of an earlier task | Lists your last 50 tasks that were started with an API key, and puts a result in the note. |

## While a task works

A task takes from ten seconds to many minutes. Until it is done, one line stands in the note, and the result takes the place of that line. You can keep writing, rename the note, or close Obsidian: the agent works in the cloud, and the result arrives when Obsidian is open again on the device where you started the task.

- If the connection drops while a task starts, the plugin asks again. The same task is not started, or paid for, twice.
- If you delete the line, the result goes in a new note.
- To stop a task, open it in Automatio.

## What the plugin sends, and where

- **Network use.** The plugin talks to one service, `https://automatio.ai`, and only when you use a command, press **Test the key**, or have a task that is still working. It sends your API key with what you typed: a question, a web address, or your instructions with the text you selected. It never sends other notes, names of notes, or your vault.
- **On the server.** Automatio keeps your tasks and their results in your account, as described in the [privacy policy](https://automatio.ai/privacy). [Terms](https://automatio.ai/terms-of-service).
- **Your API key** is kept in Obsidian's secret storage on this device. It is not in the plugin's settings file, so it does not sync; add it on each device. On a Linux computer without a keyring, Obsidian cannot encrypt its secret storage, and says so.
- The plugin collects no usage data.
- Text from the web can hold code that the Dataview or Templater plugins would run. The plugin makes such code inactive before it puts the text in a note.

## Help

Write to [support@automatio.ai](mailto:support@automatio.ai) or open an issue here. The API is described at [automatio.ai/api-docs](https://automatio.ai/api-docs).

## Development

```
npm ci
npm run build
npm run lint
npm test
```

`npm test` runs against a local stand-in for the Automatio API. `node test/real-app.mjs <path to the obsidian binary>` goes through every command in the real app on Linux, with the same stand-in.
