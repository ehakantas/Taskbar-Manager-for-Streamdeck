/**
 * Plugin-wide settings, stored in Stream Deck's global settings. Only the blacklist is shared
 * between keys; everything else is a per-key setting (see {@link KeySettings}).
 */
export type GlobalSettings = {
	/** Apps never shown on Open App keys. */
	blacklist?: BlacklistEntry[];
	/** @deprecated 0.1 setting (one executable per line); migrated into `blacklist`. */
	hiddenApps?: string;
	/** @deprecated 0.1/0.2 shared setting; now per key. Used only as the default for keys that never set it. */
	holdMs?: number | string;
	/** @deprecated 0.1/0.2 shared setting; now per key. Used only as the default for keys that never set it. */
	showNames?: boolean;
	/** @deprecated No longer an option: pinned apps are always left off Open App keys. */
	hidePinned?: boolean;
};

/** Settings every Open App and Pinned App key has on its own. */
export type KeySettings = {
	/** Show the app name under the icon. */
	showNames?: boolean;
	/** How long the key must be held to close the app, in milliseconds. */
	holdMs?: number | string;
};

/** Per-key settings with defaults applied. */
export type ResolvedKeySettings = {
	showNames: boolean;
	holdMs: number;
};

/** One blacklisted app. */
export type BlacklistEntry = {
	/** Full executable path (or a bare file name such as "Spotify.exe"). */
	key: string;
	/** Name shown in the settings list. */
	name: string;
};

/** Normalised global settings with defaults applied. */
export type ResolvedGlobalSettings = {
	holdMs: number;
	/** The user's blacklist. */
	blacklist: BlacklistEntry[];
	/** Everything hidden from Open App keys (the blacklist keys). */
	hiddenApps: string[];
	/** Old shared values, used as defaults for keys that never set their own. */
	legacyKeyDefaults: KeySettings;
};

/**
 * Stream Deck itself. It is shown on keys like any other app (unless blacklisted), but never
 * counts as "the app you were just using" when an empty Pinned App key is tapped.
 */
export const STREAM_DECK_APPS = ["StreamDeck.exe"];

export const DEFAULT_HOLD_MS = 1200;
export const MIN_HOLD_MS = 300;
export const MAX_HOLD_MS = 5000;

/**
 * Applies defaults and normalises user input.
 */
export function resolveGlobalSettings(raw: GlobalSettings | undefined): ResolvedGlobalSettings {
	const settings = raw ?? {};
	const blacklist = resolveBlacklist(settings);
	return {
		holdMs: clampHold(settings.holdMs),
		blacklist,
		hiddenApps: blacklist.map((entry) => entry.key),
		legacyKeyDefaults: { showNames: settings.showNames, holdMs: settings.holdMs },
	};
}

/**
 * Applies defaults to one key's settings. Keys that never set a value fall back to the old
 * shared value (if the user had one), then to the built-in default.
 */
export function resolveKeySettings(key: KeySettings | undefined, legacy: KeySettings = {}): ResolvedKeySettings {
	const showNames = key?.showNames ?? legacy.showNames;
	return {
		showNames: typeof showNames === "boolean" ? showNames : true,
		holdMs: clampHold(key?.holdMs ?? legacy.holdMs),
	};
}

/**
 * Reads the blacklist, migrating the 0.1 "hidden apps" text list when no blacklist exists yet.
 * Invalid and duplicate entries are dropped.
 */
export function resolveBlacklist(settings: GlobalSettings): BlacklistEntry[] {
	// The 0.1 list always started with StreamDeck.exe as a built-in default, so that entry is not migrated.
	const source: unknown[] = Array.isArray(settings.blacklist)
		? settings.blacklist
		: parseAppList(settings.hiddenApps)
				.filter((key) => !appMatchesList(key, STREAM_DECK_APPS))
				.map((key) => ({ key, name: baseName(key).replace(/\.exe$/i, "") }));
	const seen = new Set<string>();
	const result: BlacklistEntry[] = [];
	for (const item of source) {
		if (!item || typeof item !== "object") {
			continue;
		}
		const key = typeof (item as BlacklistEntry).key === "string" ? (item as BlacklistEntry).key.trim() : "";
		if (key.length === 0 || seen.has(normalisePath(key))) {
			continue;
		}
		seen.add(normalisePath(key));
		const name = typeof (item as BlacklistEntry).name === "string" && (item as BlacklistEntry).name.trim() ? (item as BlacklistEntry).name.trim() : baseName(key);
		result.push({ key, name });
	}
	return result;
}

/**
 * Parses a hold duration, falling back to the default and clamping to a sane range.
 */
export function clampHold(value: number | string | undefined): number {
	const parsed = typeof value === "string" ? Number.parseInt(value, 10) : value;
	if (parsed === undefined || !Number.isFinite(parsed)) {
		return DEFAULT_HOLD_MS;
	}
	return Math.min(MAX_HOLD_MS, Math.max(MIN_HOLD_MS, Math.round(parsed)));
}

/**
 * Splits a user-entered list (newlines, commas or semicolons) into trimmed, non-empty entries.
 */
export function parseAppList(value: string | undefined): string[] {
	if (!value) {
		return [];
	}
	return value
		.split(/[\r\n,;]+/)
		.map((entry) => entry.trim().replace(/^"(.*)"$/, "$1"))
		.filter((entry) => entry.length > 0);
}

/**
 * Returns true when `appKey` (a full executable path) matches any entry of `list`.
 * An entry matches either the full path (ignoring version numbers, see {@link samePath})
 * or just the file name, case-insensitively. File names may omit the `.exe` extension.
 */
export function appMatchesList(appKey: string, list: readonly string[]): boolean {
	if (list.length === 0) {
		return false;
	}
	const key = normalisePath(appKey);
	const fileName = baseName(key);
	const fileStem = fileName.replace(/\.exe$/, "");
	return list.some((entry) => {
		const candidate = normalisePath(entry);
		if (candidate.includes("\\")) {
			return samePath(candidate, key);
		}
		return candidate === fileName || candidate === fileStem;
	});
}

/** Version numbers such as 1.2, 0.10.5 or 2.2450.6.0 (two to four dot-separated numbers). */
const VERSION_PATTERN = /\d+(?:\.\d+){1,3}/g;

/**
 * Normalises a path and replaces every version number in it with `*`, so that
 * `...\AnthropicClaude\app-0.10.5\claude.exe` and `...\app-0.11.2\claude.exe` compare equal.
 * Apps that install each update into a new versioned folder (Squirrel installers such as Claude,
 * Discord or Slack; Microsoft Store packages) keep matching their pinned keys after updating.
 */
export function versionlessPath(value: string): string {
	return normalisePath(value).replace(VERSION_PATTERN, "*");
}

/**
 * True when two paths point at the same app: identical, or identical apart from version numbers.
 */
export function samePath(a: string, b: string): boolean {
	const left = normalisePath(a);
	const right = normalisePath(b);
	return left === right || versionlessPath(left) === versionlessPath(right);
}

/**
 * Lowercases a Windows path and unifies separators so paths can be compared.
 */
export function normalisePath(value: string): string {
	return value.trim().replace(/\//g, "\\").toLowerCase();
}

/**
 * Returns the last path segment.
 */
export function baseName(value: string): string {
	const parts = value.split(/[\\/]/);
	return parts[parts.length - 1] ?? value;
}

/**
 * Cleans up a path that came from a property inspector file picker
 * (which may be URL-encoded or use forward slashes).
 */
export function cleanPickedPath(value: string | undefined): string | undefined {
	if (!value) {
		return undefined;
	}
	let result = value.trim();
	if (/%[0-9a-f]{2}/i.test(result)) {
		try {
			result = decodeURIComponent(result);
		} catch {
			// Keep the raw value.
		}
	}
	if (/^[a-z]:\//i.test(result)) {
		result = result.replace(/\//g, "\\");
	}
	return result.length > 0 ? result : undefined;
}
