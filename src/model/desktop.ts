import type { WindowInfo } from "../helper/protocol.ts";
import { appMatchesList, normalisePath, samePath } from "./settings.ts";

/** All taskbar windows of one app, shown on a single key. */
export type AppGroup = {
	/** Normalised (lowercase) app key, used for matching. */
	key: string;
	/** App key as reported by the helper (original casing), used for launching. */
	appKey: string;
	appName: string;
	/** Windows in stable order (oldest first), used for cycling. */
	windows: WindowInfo[];
	/** True when one of the app's windows is the foreground window. */
	focused: boolean;
	/** True when any of the app's windows requests attention. */
	attention: boolean;
};

/**
 * Tracks the helper's view of the desktop and turns it into ordered app groups.
 *
 * Group order is "first seen" order, which mimics how the Windows taskbar appends new
 * apps at the end and keeps existing ones in place.
 */
export class DesktopState {
	#windows: WindowInfo[] = [];
	#foreground = "0";
	#firstSeenApp = new Map<string, number>();
	#firstSeenWindow = new Map<string, number>();
	#sequence = 0;
	#lastForegroundApp: string | undefined;
	#hiddenFromTracking: readonly string[] = [];

	/**
	 * Apps (executable names or paths) that never count as "the app the user was last in",
	 * such as Stream Deck itself.
	 */
	set ignoredForFocusTracking(list: readonly string[]) {
		this.#hiddenFromTracking = list;
	}

	/** The current foreground window handle ("0" when none). */
	get foreground(): string {
		return this.#foreground;
	}

	/** All known taskbar windows in z-order (topmost first). */
	get windows(): readonly WindowInfo[] {
		return this.#windows;
	}

	/**
	 * The app key of the most recent foreground app, ignoring Stream Deck and other ignored apps.
	 * Used by empty Pinned App keys ("pin the app I was just using").
	 */
	get lastForegroundApp(): string | undefined {
		return this.#lastForegroundApp;
	}

	/**
	 * Applies a `windows` event from the helper.
	 */
	update(foreground: string, windows: WindowInfo[]): void {
		this.#windows = windows;
		this.#foreground = foreground;

		const liveApps = new Set<string>();
		const liveWindows = new Set<string>();
		// Iterate bottom-up so that, among windows appearing in the same update,
		// the one lower in z-order (usually older) gets the earlier sequence number.
		for (let i = windows.length - 1; i >= 0; i--) {
			const window = windows[i];
			const key = normalisePath(window.appKey);
			liveApps.add(key);
			liveWindows.add(window.id);
			if (!this.#firstSeenApp.has(key)) {
				this.#firstSeenApp.set(key, this.#sequence++);
			}
			if (!this.#firstSeenWindow.has(window.id)) {
				this.#firstSeenWindow.set(window.id, this.#sequence++);
			}
		}
		for (const key of [...this.#firstSeenApp.keys()]) {
			if (!liveApps.has(key)) {
				this.#firstSeenApp.delete(key);
			}
		}
		for (const id of [...this.#firstSeenWindow.keys()]) {
			if (!liveWindows.has(id)) {
				this.#firstSeenWindow.delete(id);
			}
		}

		const fg = windows.find((w) => w.id === foreground);
		if (fg && !appMatchesList(fg.appKey, this.#hiddenFromTracking)) {
			this.#lastForegroundApp = fg.appKey;
		}
	}

	/**
	 * Returns app groups in taskbar order.
	 * @param hidden Executable names or paths to leave out.
	 */
	groups(hidden: readonly string[] = []): AppGroup[] {
		const byKey = new Map<string, AppGroup>();
		for (const window of this.#windows) {
			if (appMatchesList(window.appKey, hidden)) {
				continue;
			}
			const key = normalisePath(window.appKey);
			let group = byKey.get(key);
			if (!group) {
				group = {
					key,
					appKey: window.appKey,
					appName: window.appName,
					windows: [],
					focused: false,
					attention: false,
				};
				byKey.set(key, group);
			}
			group.windows.push(window);
			group.focused ||= window.id === this.#foreground;
			group.attention ||= window.attention;
		}

		const order = (key: string) => this.#firstSeenApp.get(key) ?? Number.MAX_SAFE_INTEGER;
		const windowOrder = (id: string) => this.#firstSeenWindow.get(id) ?? Number.MAX_SAFE_INTEGER;
		const result = [...byKey.values()].sort((a, b) => order(a.key) - order(b.key));
		for (const group of result) {
			group.windows.sort((a, b) => windowOrder(a.id) - windowOrder(b.id));
		}
		return result;
	}

	/**
	 * Finds the group for an app key (full executable path, any casing). When no path matches
	 * exactly, a path that differs only in version numbers matches (the app was updated).
	 */
	group(appKey: string): AppGroup | undefined {
		const key = normalisePath(appKey);
		const groups = this.groups();
		return groups.find((g) => g.key === key) ?? groups.find((g) => samePath(g.key, key));
	}
}

/** What a tap on an app key should do. */
export type TapDecision =
	| { kind: "focus"; windowId: string }
	| { kind: "minimize"; windowId: string }
	| { kind: "none" };

/**
 * Decides what a tap on an app key does, mirroring the taskbar:
 * - app not in front: bring its most recently used window to the front (restoring it if minimised);
 * - app in front with one window: minimise it;
 * - app in front with several windows: cycle to the next window.
 *
 * @param group The app's group.
 * @param zOrder All windows in z-order (topmost first), used to find the most recently used window.
 * @param foreground The current foreground window handle.
 */
export function decideTap(group: AppGroup, zOrder: readonly WindowInfo[], foreground: string): TapDecision {
	if (group.windows.length === 0) {
		return { kind: "none" };
	}
	const current = group.windows.findIndex((w) => w.id === foreground);
	if (current === -1) {
		// Prefer a window that asks for attention, then the most recently used one.
		const attention = group.windows.find((w) => w.attention);
		if (attention) {
			return { kind: "focus", windowId: attention.id };
		}
		const ids = new Set(group.windows.map((w) => w.id));
		const recent = zOrder.find((w) => ids.has(w.id)) ?? group.windows[0];
		return { kind: "focus", windowId: recent.id };
	}
	if (group.windows.length === 1) {
		return { kind: "minimize", windowId: group.windows[0].id };
	}
	const next = group.windows[(current + 1) % group.windows.length];
	return { kind: "focus", windowId: next.id };
}
