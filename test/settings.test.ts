import assert from "node:assert/strict";
import { test } from "node:test";

import {
	DEFAULT_HOLD_MS,
	appMatchesList,
	clampHold,
	cleanPickedPath,
	parseAppList,
	resolveGlobalSettings,
} from "../src/model/settings.ts";

test("defaults hide Stream Deck and show names", () => {
	const settings = resolveGlobalSettings(undefined);
	assert.deepEqual(settings.hiddenApps, ["StreamDeck.exe"]);
	assert.equal(settings.showNames, true);
	assert.equal(settings.hidePinned, true);
	assert.equal(settings.holdMs, DEFAULT_HOLD_MS);
});

test("an emptied hidden list stays empty", () => {
	assert.deepEqual(resolveGlobalSettings({ hiddenApps: "" }).hiddenApps, []);
});

test("hold duration is parsed and clamped", () => {
	assert.equal(clampHold("1200"), 1200);
	assert.equal(clampHold(10), 300);
	assert.equal(clampHold(99999), 5000);
	assert.equal(clampHold("abc"), DEFAULT_HOLD_MS);
});

test("app lists split on newlines, commas and semicolons", () => {
	assert.deepEqual(parseAppList(' Spotify.exe\r\n"discord.exe" ,notepad; \n'), ["Spotify.exe", "discord.exe", "notepad"]);
});

test("apps match by file name, stem or full path, ignoring case", () => {
	const chrome = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
	assert.ok(appMatchesList(chrome, ["CHROME.EXE"]));
	assert.ok(appMatchesList(chrome, ["chrome"]));
	assert.ok(appMatchesList(chrome, ["c:/program files/google/chrome/application/chrome.exe"]));
	assert.ok(!appMatchesList(chrome, ["C:\\Other\\chrome.exe"]));
	assert.ok(!appMatchesList(chrome, ["chro"]));
});

test("picked paths are decoded and use backslashes", () => {
	assert.equal(cleanPickedPath("C:/Program%20Files/App/app.exe"), "C:\\Program Files\\App\\app.exe");
	assert.equal(cleanPickedPath("  "), undefined);
	assert.equal(cleanPickedPath("shell:AppsFolder\\Microsoft.WindowsCalculator_8wekyb3d8bbwe!App"), "shell:AppsFolder\\Microsoft.WindowsCalculator_8wekyb3d8bbwe!App");
});
