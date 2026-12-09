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

## Privacy

Taskview Manager reads window titles, app names and icons only to draw your keys. Nothing is stored or sent anywhere. See [PRIVACY.md](PRIVACY.md).
