import streamDeck from "@elgato/streamdeck";

import { OpenAppAction } from "./actions/open-app.ts";
import { PageAction } from "./actions/page.ts";
import { PinnedAppAction } from "./actions/pinned-app.ts";
import { runtime } from "./runtime.ts";

// "info" keeps logs useful without recording window titles; switch to "trace" when debugging.
streamDeck.logger.setLevel("info");

streamDeck.actions.registerAction(new OpenAppAction());
streamDeck.actions.registerAction(new PinnedAppAction());
streamDeck.actions.registerAction(new PageAction());

await streamDeck.connect();
await runtime.start();
