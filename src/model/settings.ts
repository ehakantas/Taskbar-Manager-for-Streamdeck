/**
 * Plugin-wide settings, stored in Stream Deck's global settings and edited from any
 * Open App key's property inspector.
 */
export type GlobalSettings = {
	/** How long a key must be held to trigger the hold action (close), in milliseconds. */
	holdMs?: number | string;
	/** Apps never shown on Open App keys, one executable name or path per line. */
	hiddenApps?: string;
	/** Show the app name under the icon. */
	showNames?: boolean;
	/** Do not repeat apps that already have a visible Pinned App key. */
	hidePinned?: boolean;
};

/** Normalised global settings with defaults applied. */
export type ResolvedGlobalSettings = {
	holdMs: number;
	hiddenApps: string[];
	showNames: boolean;
	hidePinned: boolean;
};

/** Executables that are hidden unless the user removes them from the list. */
export const DEFAULT_HIDDEN_APPS = ["StreamDeck.exe"];

export const DEFAULT_HOLD_MS = 800;
export const MIN_HOLD_MS = 300;
export const MAX_HOLD_MS = 5000;

/**
 * Applies defaults and normalises user input.
 */
export function resolveGlobalSettings(raw: GlobalSettings | undefined): ResolvedGlobalSettings {
	const settings = raw ?? {};
	return {
		holdMs: clampHold(settings.holdMs),
		hiddenApps: settings.hiddenApps === undefined ? [...DEFAULT_HIDDEN_APPS] : parseAppList(settings.hiddenApps),
		showNames: settings.showNames ?? true,
		hidePinned: settings.hidePinned ?? true,
	};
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
 * An entry matches either the full path or just the file name, case-insensitively.
 * File names may omit the `.exe` extension.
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
			return candidate === key;
		}
		return candidate === fileName || candidate === fileStem;
	});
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
