/**
 * Wire protocol between the plugin and the native window helper.
 *
 * Transport: newline-delimited JSON over the helper's stdin (commands) and stdout (events).
 * Each line is exactly one JSON object. The helper never writes anything else to stdout;
 * diagnostics go to stderr.
 */

/** One top-level window as the taskbar would show it. */
export type WindowInfo = {
	/** Native window handle, as a decimal string. Stable for the window's lifetime. */
	id: string;
	/** Owning process id (for UWP apps, the real app process, not ApplicationFrameHost). */
	pid: number;
	/** Current window title. */
	title: string;
	/** Grouping key: the full path of the app's executable (or a fallback key when unknown). */
	appKey: string;
	/** Friendly app name (FileDescription of the executable, or the file name). */
	appName: string;
	/** True when the window is minimised. */
	minimized: boolean;
	/** True when the window has requested attention (taskbar flash) and has not been activated since. */
	attention: boolean;
};

/** Events sent from the helper to the plugin. */
export type HelperEvent =
	| { type: "hello"; version: string; platform: string }
	| {
			type: "windows";
			/** Handle of the current foreground window, or "0" when none. */
			foreground: string;
			/** Taskbar windows in z-order (topmost first). */
			windows: WindowInfo[];
	  }
	| { type: "icon"; appKey: string; png: string }
	| { type: "result"; requestId: number; ok: boolean; message?: string }
	| { type: "log"; level: "info" | "warn" | "error"; message: string };

/** Commands sent from the plugin to the helper. */
export type HelperCommand =
	| { cmd: "focus"; id: string }
	| { cmd: "minimize"; id: string }
	| { cmd: "close"; id: string }
	| { cmd: "launch"; path: string; args?: string }
	| { cmd: "icon"; path: string }
	| { cmd: "refresh" };

/** A command with the request id the client attaches before sending. */
export type HelperRequest = HelperCommand & { requestId: number };

/**
 * Parses one line of helper output. Returns `undefined` for blank or malformed lines.
 */
export function parseHelperLine(line: string): HelperEvent | undefined {
	const trimmed = line.trim();
	if (trimmed.length === 0) {
		return undefined;
	}
	try {
		const value = JSON.parse(trimmed) as unknown;
		if (value && typeof value === "object" && typeof (value as { type?: unknown }).type === "string") {
			return value as HelperEvent;
		}
	} catch {
		// Fall through.
	}
	return undefined;
}
