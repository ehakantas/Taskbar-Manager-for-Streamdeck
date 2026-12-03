import assert from "node:assert/strict";
import { test } from "node:test";

import {
	DEFAULT_HOLD_MS,
	appMatchesList,
	clampHold,
	cleanPickedPath,
	parseAppList,
	resolveBlacklist,
	resolveGlobalSettings,
	resolveKeySettings,
	samePath,
	versionlessPath,
} from "../src/model/settings.ts";

test("nothing is hidden by default, not even Stream Deck", () => {
	assert.deepEqual(resolveGlobalSettings(undefined).hiddenApps, []);
});

test("key settings default to names on and the default hold time", () => {
	assert.deepEqual(resolveKeySettings(undefined), { showNames: true, holdMs: DEFAULT_HOLD_MS });
});

test("each key keeps its own settings; old shared values only fill gaps", () => {
	const legacy = resolveGlobalSettings({ showNames: false, holdMs: 1500 }).legacyKeyDefaults;
	assert.deepEqual(resolveKeySettings({}, legacy), { showNames: false, holdMs: 1500 });
	assert.deepEqual(resolveKeySettings({ showNames: true, holdMs: 600 }, legacy), { showNames: true, holdMs: 600 });
});

test("the blacklist is what gets hidden", () => {
	const settings = resolveGlobalSettings({ blacklist: [{ key: "C:\\Apps\\Spotify.exe", name: "Spotify" }] });
	assert.deepEqual(settings.hiddenApps, ["C:\\Apps\\Spotify.exe"]);
	assert.deepEqual(resolveGlobalSettings({ blacklist: [] }).hiddenApps, []);
});

test("the 0.1 hidden apps list is migrated into the blacklist", () => {
	const settings = resolveGlobalSettings({ hiddenApps: "StreamDeck.exe\nSpotify.exe" });
	assert.deepEqual(settings.blacklist, [{ key: "Spotify.exe", name: "Spotify" }]);
});

test("an existing blacklist wins over the old list and drops bad or duplicate entries", () => {
	const blacklist = resolveBlacklist({
		hiddenApps: "Discord.exe",
		blacklist: [
			{ key: "C:\\Apps\\Code.exe", name: "Visual Studio Code" },
			{ key: "c:/apps/code.exe", name: "dup" },
			{ key: "", name: "empty" },
			{ key: "StreamDeck.exe", name: "Stream Deck" },
			{ key: "notepad.exe", name: "" },
		],
	});
	assert.deepEqual(blacklist, [
		{ key: "C:\\Apps\\Code.exe", name: "Visual Studio Code" },
		{ key: "StreamDeck.exe", name: "Stream Deck" },
		{ key: "notepad.exe", name: "notepad.exe" },
	]);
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

test("paths that differ only by version numbers match", () => {
	assert.ok(samePath("C:\\Users\\E\\AppData\\Local\\AnthropicClaude\\app-0.10.5\\claude.exe", "c:\\users\\e\\appdata\\local\\anthropicclaude\\app-0.11.2\\Claude.exe"));
	assert.ok(
		samePath(
			"C:\\Program Files\\WindowsApps\\5319275A.WhatsAppDesktop_2.2450.6.0_x64__cv1g1gvanyjgm\\WhatsApp.Root.exe",
			"C:\\Program Files\\WindowsApps\\5319275A.WhatsAppDesktop_2.2501.1.0_x64__cv1g1gvanyjgm\\WhatsApp.Root.exe",
		),
	);
	assert.ok(!samePath("C:\\Apps\\app-1.0\\claude.exe", "C:\\Apps\\app-1.0\\other.exe"));
	assert.ok(!samePath("C:\\Apps\\one\\app.exe", "C:\\Apps\\two\\app.exe"));
	assert.equal(versionlessPath("C:\\A\\app-0.10.5\\x.exe"), "c:\\a\\app-*\\x.exe");
});

test("a blacklisted path still matches after the app updates", () => {
	assert.ok(appMatchesList("C:\\Apps\\app-2.0.1\\slack.exe", ["C:\\Apps\\app-1.9.0\\slack.exe"]));
});
