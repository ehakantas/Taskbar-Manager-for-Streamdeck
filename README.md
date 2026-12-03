# Taskview Manager

A free Stream Deck plugin that puts your taskbar on your Stream Deck. Every open app gets a key with its real icon. Tap to switch, tap again to minimise, hold to close.

> Status: **0.1 MVP, Windows only.** macOS, per-window mode, Stream Deck + dials, filters and window actions are planned next.

## Features

| Action | What it does |
| --- | --- |
| **Open App** | Shows one open app. Place it on as many keys as you like: the keys fill with your open apps in taskbar order, row by row. Tap to bring the app to the front (restoring it if minimised). Tap again to minimise it, or to cycle through its windows when it has several. Hold to close it. The focused app has a blue ring, apps that flash in the taskbar pulse orange, and a badge shows the window count. |
| **Pinned App** | Always shows the same app. Launches it when it is closed, behaves like Open App when it is running. Choose the app from a dropdown of your open apps and windows, browse for an `.exe`, or tap an empty Pinned App key to pin the app you were just using. |
| **Next Page** | When there are more apps than Open App keys, tap for the next page and hold to go back. |

Each Open App and Pinned App key has its own settings: show the app name, and how long to hold to close. Pinned App keys also have a custom name. Apps that have a Pinned App key are not repeated on Open App keys.

The only shared setting is the **blacklist** of apps that never appear on Open App keys. Add apps to the blacklist from a dropdown of your open apps and windows, or browse for an `.exe`; remove them with one click.

## Requirements

- Windows 10 or 11 (64-bit)
- Stream Deck app 7.1 or later

Nothing else needs to be installed. Stream Deck ships the Node.js runtime the plugin runs on, and the window helper is a single self-contained executable (NativeAOT), so .NET is not required. CI fails the build if the helper ever needs extra files.

## How it works

The plugin is written in TypeScript on Elgato's [Stream Deck SDK v3](https://docs.elgato.com/streamdeck/sdk/introduction/getting-started). All window work happens in a small native helper (`TaskviewHelper.exe`, C# compiled with NativeAOT, no .NET install needed) that the plugin starts and talks to over newline-delimited JSON on stdin/stdout:

- the helper lists the windows the taskbar would show (visible, not cloaked, not tool or owned windows), resolves Store apps to their real process, and pushes the list whenever something changes (shell hook and WinEvent hooks, plus a 2-second safety rescan);
- it sends each app's icon once, as a PNG (for Microsoft Store / packaged apps such as WhatsApp, the logo is read from the package's `AppxManifest.xml`, because their executables usually have no icon);
- the plugin decides what goes on which key and sends commands back: `focus`, `minimize`, `close`, `launch`, `icon`, `refresh`.

See [`src/helper/protocol.ts`](src/helper/protocol.ts) for the full protocol.

```
src/
  plugin.ts              entry point, registers actions
  runtime.ts             shared state: helper process, desktop model, icons, paging, rendering
  actions/               Open App, Pinned App, Next Page
  model/                 pure logic (grouping, tap behaviour, slots, settings), unit-tested
  render/key-image.ts    SVG key images
  helper/                helper process client and protocol types
native/windows/TaskviewHelper/   C# window helper
com.taskviewmanager.plugin.sdPlugin/   the plugin bundle (manifest, images, settings panels in ui/)
```

## Development

Prerequisites: Node.js 24, the Stream Deck app, and for the helper the .NET 8 SDK with the Visual Studio "Desktop development with C++" workload (NativeAOT needs the MSVC linker).

```powershell
npm install
npm run build:helper      # builds TaskviewHelper.exe into the .sdPlugin bundle
npm run build             # bundles the plugin
npx streamdeck link com.taskviewmanager.plugin.sdPlugin   # once, installs the plugin for development
npm run watch             # rebuilds and restarts the plugin on changes
```

Other scripts: `npm test` (unit tests), `npm run typecheck`, `npm run validate` (manifest), `npm run pack` (creates `dist/*.streamDeckPlugin`).

Every push to `main` runs the GitHub Actions workflow in `.github/workflows/build.yml`, which tests, builds the helper with NativeAOT and uploads an installable `.streamDeckPlugin` as a build artifact.

Logs are in `com.taskviewmanager.plugin.sdPlugin/logs/`.

## Known limitations (0.1)

- Windows only.
- Apps are grouped by executable, so all Chrome windows share one key (per-window mode is planned).
- Pinned apps survive updates that install into a new versioned folder (Claude, Discord, Slack, Store apps): the pin follows the new version automatically.
- Only windows on the current virtual desktop are shown, like the default taskbar.
- Store apps can only be pinned with a `shell:AppsFolder\<AppID>` path and are not detected as running by Pinned App.
- Apps running as administrator cannot be switched to or closed from a non-elevated Stream Deck (a Windows security rule).

## Privacy

Taskview Manager reads window titles, app names and icons only to draw your keys. Nothing is stored or sent anywhere. See [PRIVACY.md](PRIVACY.md).
