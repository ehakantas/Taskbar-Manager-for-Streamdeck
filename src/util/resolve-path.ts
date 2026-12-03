import { existsSync, readdirSync, statSync } from "node:fs";

/** Matches version numbers inside one path segment, such as "app-0.10.5" or "Pkg_2.2450.6.0_x64". */
const VERSION_PATTERN = /\d+(?:\.\d+){1,3}/g;

function escapeRegExp(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Finds the current location of an app whose pinned path no longer exists because the app was
 * updated into a new versioned folder (for example `...\app-0.10.5\claude.exe` became
 * `...\app-0.11.2\claude.exe`). Each path segment that contains a version number is matched
 * against its siblings on disk; among the candidates that exist, the most recently modified wins.
 *
 * Returns the path unchanged when it exists or when nothing better is found.
 */
export function resolveVersionedPath(path: string): string {
	try {
		if (existsSync(path)) {
			return path;
		}
	} catch {
		return path;
	}
	const separator = path.includes("\\") ? "\\" : "/";
	const segments = path.split(separator);
	let candidates = [segments[0]];
	for (let i = 1; i < segments.length; i++) {
		const segment = segments[i];
		if (!VERSION_PATTERN.test(segment)) {
			VERSION_PATTERN.lastIndex = 0;
			candidates = candidates.map((base) => base + separator + segment);
			continue;
		}
		VERSION_PATTERN.lastIndex = 0;
		const pattern = new RegExp(
			`^${segment
				.split(VERSION_PATTERN)
				.map(escapeRegExp)
				.join("\\d+(?:\\.\\d+){1,3}")}$`,
			"i",
		);
		const next: string[] = [];
		for (const base of candidates) {
			let entries: string[] = [];
			try {
				// "" is the POSIX root and "C:" a drive letter; both need a trailing separator.
				entries = readdirSync(base === "" || base.endsWith(":") ? base + separator : base);
			} catch {
				continue;
			}
			for (const entry of entries) {
				if (pattern.test(entry)) {
					next.push(base + separator + entry);
				}
			}
		}
		candidates = next;
		if (candidates.length === 0) {
			return path;
		}
	}

	let best: string | undefined;
	let bestTime = -Infinity;
	for (const candidate of candidates) {
		try {
			const time = statSync(candidate).mtimeMs;
			if (time > bestTime) {
				bestTime = time;
				best = candidate;
			}
		} catch {
			// Does not exist.
		}
	}
	return best ?? path;
}
