import assert from "node:assert/strict";
import { test } from "node:test";

import type { WindowInfo } from "../src/helper/protocol.ts";
import { DesktopState, decideTap } from "../src/model/desktop.ts";

const CHROME = "C:\\Apps\\chrome.exe";
const CODE = "C:\\Apps\\Code.exe";
const DECK = "C:\\Program Files\\Elgato\\StreamDeck\\StreamDeck.exe";

function win(id: string, appKey: string, extra: Partial<WindowInfo> = {}): WindowInfo {
	return { id, pid: 1, title: `Window ${id}`, appKey, appName: appKey.split("\\").pop()!, minimized: false, attention: false, ...extra };
}

test("groups windows by app in first-seen order", () => {
	const desktop = new DesktopState();
	desktop.update("1", [win("1", CHROME)]);
	desktop.update("2", [win("2", CODE), win("1", CHROME)]);
	desktop.update("3", [win("3", CHROME), win("2", CODE), win("1", CHROME)]);

	const groups = desktop.groups();
	assert.deepEqual(
		groups.map((g) => g.appKey),
		[CHROME, CODE],
	);
	assert.deepEqual(
		groups[0].windows.map((w) => w.id),
		["1", "3"],
	);
	assert.equal(groups[0].focused, true);
	assert.equal(groups[1].focused, false);
});

test("a closed app loses its place and comes back at the end", () => {
	const desktop = new DesktopState();
	desktop.update("0", [win("2", CODE), win("1", CHROME)]);
	desktop.update("0", [win("2", CODE)]);
	desktop.update("0", [win("4", CHROME), win("2", CODE)]);
	assert.deepEqual(
		desktop.groups().map((g) => g.appKey),
		[CODE, CHROME],
	);
});

test("hidden apps are left out and case does not matter", () => {
	const desktop = new DesktopState();
	desktop.update("0", [win("1", CHROME), win("2", DECK), win("3", "c:\\apps\\CHROME.EXE")]);
	const groups = desktop.groups(["streamdeck.exe"]);
	assert.equal(groups.length, 1);
	assert.equal(groups[0].windows.length, 2);
});

test("attention on any window marks the app", () => {
	const desktop = new DesktopState();
	desktop.update("0", [win("1", CHROME), win("2", CHROME, { attention: true })]);
	assert.equal(desktop.groups()[0].attention, true);
});

test("last foreground app ignores Stream Deck", () => {
	const desktop = new DesktopState();
	desktop.ignoredForFocusTracking = ["StreamDeck.exe"];
	desktop.update("1", [win("1", CHROME), win("2", DECK)]);
	desktop.update("2", [win("2", DECK), win("1", CHROME)]);
	assert.equal(desktop.lastForegroundApp, CHROME);
});

test("tap focuses the most recently used window of a background app", () => {
	const desktop = new DesktopState();
	desktop.update("9", [win("9", CODE), win("1", CHROME), win("3", CHROME)]);
	desktop.update("9", [win("9", CODE), win("3", CHROME), win("1", CHROME)]);
	const chrome = desktop.group(CHROME)!;
	assert.deepEqual(decideTap(chrome, desktop.windows, desktop.foreground), { kind: "focus", windowId: "3" });
});

test("tap prefers a window that asks for attention", () => {
	const desktop = new DesktopState();
	desktop.update("9", [win("9", CODE), win("1", CHROME), win("3", CHROME, { attention: true })]);
	assert.deepEqual(decideTap(desktop.group(CHROME)!, desktop.windows, "9"), { kind: "focus", windowId: "3" });
});

test("tap on the focused single-window app minimises it", () => {
	const desktop = new DesktopState();
	desktop.update("1", [win("1", CHROME)]);
	assert.deepEqual(decideTap(desktop.group(CHROME)!, desktop.windows, "1"), { kind: "minimize", windowId: "1" });
});

test("tap on the focused multi-window app cycles through windows in stable order", () => {
	const desktop = new DesktopState();
	desktop.update("1", [win("3", CHROME), win("2", CHROME), win("1", CHROME)]);
	const group = desktop.group(CHROME)!;
	assert.deepEqual(
		group.windows.map((w) => w.id),
		["1", "2", "3"],
	);
	assert.deepEqual(decideTap(group, desktop.windows, "1"), { kind: "focus", windowId: "2" });
	assert.deepEqual(decideTap(group, desktop.windows, "3"), { kind: "focus", windowId: "1" });
});

test("a pinned path from an older version finds the updated running app", () => {
	const desktop = new DesktopState();
	desktop.update("0", [win("1", "C:\\Local\\AnthropicClaude\\app-0.11.2\\claude.exe")]);
	assert.equal(desktop.group("C:\\Local\\AnthropicClaude\\app-0.10.5\\claude.exe")?.windows[0].id, "1");
});
