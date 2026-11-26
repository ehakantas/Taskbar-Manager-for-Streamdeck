import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

import { type HelperCommand, type HelperEvent, parseHelperLine } from "./protocol.ts";

export type HelperStatus = "unsupported" | "missing" | "starting" | "running" | "restarting";

type Logger = {
	info(message: string): void;
	warn(message: string): void;
	error(message: string): void;
	debug(message: string): void;
};

/** Delays between restarts after the helper exits, in milliseconds. */
const RESTART_DELAYS = [500, 1000, 2000, 5000, 10000, 30000];

/**
 * Locates the native helper for the current platform inside the `.sdPlugin` folder.
 * The `TASKVIEW_HELPER` environment variable overrides the path (useful while developing).
 */
export function resolveHelperPath(platform: NodeJS.Platform = process.platform): string | undefined {
	if (process.env.TASKVIEW_HELPER) {
		return process.env.TASKVIEW_HELPER;
	}
	if (platform !== "win32") {
		return undefined;
	}
	// The bundle lives at <plugin>.sdPlugin/bin/plugin.js.
	const binDir = path.dirname(fileURLToPath(import.meta.url));
	return path.join(binDir, "..", "native", "windows", "TaskviewHelper.exe");
}

/**
 * Runs the native window helper as a child process and speaks the newline-delimited JSON protocol.
 *
 * Emits:
 * - `event` (HelperEvent) for every message from the helper;
 * - `status` (HelperStatus) whenever the process state changes.
 */
export class HelperClient extends EventEmitter<{ event: [HelperEvent]; status: [HelperStatus] }> {
	#process: ChildProcessWithoutNullStreams | undefined;
	#status: HelperStatus = "starting";
	#nextRequestId = 1;
	#restartAttempt = 0;
	#restartTimer: ReturnType<typeof setTimeout> | undefined;
	#stableTimer: ReturnType<typeof setTimeout> | undefined;
	#stopped = false;
	readonly #path: string | undefined;
	readonly #logger: Logger;

	constructor(logger: Logger, helperPath: string | undefined = resolveHelperPath()) {
		super();
		this.#logger = logger;
		this.#path = helperPath;
	}

	get status(): HelperStatus {
		return this.#status;
	}

	/**
	 * Starts the helper (no-op if already running).
	 */
	start(): void {
		this.#stopped = false;
		if (this.#process) {
			return;
		}
		if (!this.#path) {
			this.#setStatus("unsupported");
			this.#logger.warn(`Taskview Manager has no window helper for platform "${process.platform}".`);
			return;
		}
		if (!existsSync(this.#path)) {
			this.#setStatus("missing");
			this.#logger.error(`Window helper not found at ${this.#path}. Build it with "npm run build:helper".`);
			return;
		}

		this.#setStatus(this.#restartAttempt > 0 ? "restarting" : "starting");
		this.#logger.info(`Starting window helper: ${this.#path}`);
		const child = spawn(this.#path, [], { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
		this.#process = child;

		createInterface({ input: child.stdout }).on("line", (line) => {
			const event = parseHelperLine(line);
			if (!event) {
				this.#logger.warn(`Ignoring malformed helper output: ${line.slice(0, 200)}`);
				return;
			}
			if (event.type === "hello") {
				this.#setStatus("running");
				// Reset the back-off once the helper has stayed up for a while.
				clearTimeout(this.#stableTimer);
				this.#stableTimer = setTimeout(() => (this.#restartAttempt = 0), 60_000);
			}
			if (event.type === "log") {
				this.#logger[event.level](`[helper] ${event.message}`);
				return;
			}
			this.emit("event", event);
		});
		createInterface({ input: child.stderr }).on("line", (line) => this.#logger.warn(`[helper stderr] ${line}`));

		child.on("error", (error) => {
			this.#logger.error(`Window helper failed: ${error.message}`);
		});
		child.on("exit", (code, signal) => {
			if (this.#process === child) {
				this.#process = undefined;
			}
			clearTimeout(this.#stableTimer);
			if (this.#stopped) {
				return;
			}
			const delay = RESTART_DELAYS[Math.min(this.#restartAttempt, RESTART_DELAYS.length - 1)];
			this.#restartAttempt++;
			this.#logger.warn(`Window helper exited (code ${code}, signal ${signal}); restarting in ${delay} ms.`);
			this.#setStatus("restarting");
			this.#restartTimer = setTimeout(() => this.start(), delay);
		});
	}

	/**
	 * Stops the helper and does not restart it.
	 */
	stop(): void {
		this.#stopped = true;
		clearTimeout(this.#restartTimer);
		clearTimeout(this.#stableTimer);
		this.#process?.stdin.end();
		this.#process?.kill();
		this.#process = undefined;
	}

	/**
	 * Sends a command. Returns false when the helper is not running.
	 */
	send(command: HelperCommand): boolean {
		const child = this.#process;
		if (!child || !child.stdin.writable) {
			return false;
		}
		const request = { ...command, requestId: this.#nextRequestId++ };
		this.#logger.debug(`-> helper ${JSON.stringify(request)}`);
		child.stdin.write(`${JSON.stringify(request)}\n`);
		return true;
	}

	#setStatus(status: HelperStatus): void {
		if (this.#status !== status) {
			this.#status = status;
			this.emit("status", status);
		}
	}
}
