import streamDeck, { type KeyAction } from "@elgato/streamdeck";
import type { JsonObject } from "@elgato/utils";

import { HelperClient, type HelperStatus } from "./helper/helper-client.ts";
import type { HelperCommand, HelperEvent } from "./helper/protocol.ts";
import { type AppGroup, DesktopState, decideTap } from "./model/desktop.ts";
import {
	type GlobalSettings,
	type KeySettings,
	type ResolvedGlobalSettings,
	type ResolvedKeySettings,
	STREAM_DECK_APPS,
	normalisePath,
	resolveGlobalSettings,
	resolveKeySettings,
} from "./model/settings.ts";
import { renderMessageKey, svgDataUrl } from "./render/key-image.ts";

const logger = streamDeck.logger.createScope("Runtime");

/** Something that can redraw all of its visible keys. */
export interface KeyRenderer {
	renderAll(): void;
}

/**
 * Shared state for all actions: the helper process, the desktop model, icons,
 * global settings, paging and the render loop.
 */
class Runtime {
	readonly desktop = new DesktopState();
	readonly helper = new HelperClient(logger);
	settings: ResolvedGlobalSettings = resolveGlobalSettings(undefined);

	/** Icons by normalised app key (base64 PNG). */
	readonly #icons = new Map<string, string>();
	readonly #iconRequests = new Set<string>();
	readonly #renderers = new Set<KeyRenderer>();
	readonly #pages = new Map<string, number>();
	readonly #lastImages = new Map<string, string>();
	#renderTimer: ReturnType<typeof setTimeout> | undefined;
	#attentionTimer: ReturnType<typeof setInterval> | undefined;
	#attentionOn = true;
	#pinnedProvider: () => string[] = () => [];
	#slotCountProvider: (deviceId: string) => number = () => 0;

	/** Alternates while any app asks for attention, so keys can pulse. */
	get attentionOn(): boolean {
		return this.#attentionOn;
	}

	get helperStatus(): HelperStatus {
		return this.helper.status;
	}

	/**
	 * Starts the helper and loads global settings. Call once, after actions are registered.
	 */
	async start(): Promise<void> {
		this.desktop.ignoredForFocusTracking = STREAM_DECK_APPS;
		this.helper.on("event", (event) => this.#onHelperEvent(event));
		this.helper.on("status", (status) => {
			logger.info(`Helper status: ${status}`);
			if (status !== "running") {
				this.#iconRequests.clear();
			}
			this.scheduleRender();
		});

		streamDeck.settings.onDidReceiveGlobalSettings<GlobalSettings>((ev) => this.#applySettings(ev.settings));
		streamDeck.ui.onSendToPlugin((ev) => {
			const payload = ev.payload as { event?: string } | null;
			if (payload && typeof payload === "object" && payload.event === "getOpenApps") {
				streamDeck.ui
					.sendToPropertyInspector({ event: "openApps", apps: this.#openAppsForSettings() })
					.catch((error: unknown) => logger.warn(`sendToPropertyInspector failed: ${String(error)}`));
			}
		});
		try {
			this.#applySettings(await streamDeck.settings.getGlobalSettings<GlobalSettings>());
		} catch (error) {
			logger.warn(`Could not read global settings: ${String(error)}`);
		}

		this.helper.start();
	}

	log(message: string): void {
		logger.info(message);
	}

	registerRenderer(renderer: KeyRenderer): void {
		this.#renderers.add(renderer);
	}

	/** Lets the Pinned App action report which app paths currently have a visible key. */
	setPinnedProvider(provider: () => string[]): void {
		this.#pinnedProvider = provider;
	}

	/** Lets the Open App action report how many slots a device shows. */
	setSlotCountProvider(provider: (deviceId: string) => number): void {
		this.#slotCountProvider = provider;
	}

	/**
	 * App groups for Open App keys: everything on the taskbar minus blacklisted apps
	 * and apps that already have a visible Pinned App key.
	 */
	openAppGroups(): AppGroup[] {
		return this.desktop.groups([...this.settings.hiddenApps, ...this.#pinnedProvider()]);
	}

	/** One key's own settings with defaults applied. */
	keySettings(settings: KeySettings | undefined): ResolvedKeySettings {
		return resolveKeySettings(settings, this.settings.legacyKeyDefaults);
	}

	slotCount(deviceId: string): number {
		return this.#slotCountProvider(deviceId);
	}

	page(deviceId: string): number {
		return this.#pages.get(deviceId) ?? 0;
	}

	setPage(deviceId: string, page: number): void {
		this.#pages.set(deviceId, page);
		this.scheduleRender(0);
	}

	/** Returns the icon for an app key, asking the helper for it once if unknown. */
	icon(appKey: string): string | undefined {
		const key = normalisePath(appKey);
		const icon = this.#icons.get(key);
		if (!icon && !this.#iconRequests.has(key) && this.helper.status === "running") {
			this.#iconRequests.add(key);
			this.helper.send({ cmd: "icon", path: appKey });
		}
		return icon;
	}

	send(command: HelperCommand): boolean {
		const sent = this.helper.send(command);
		if (!sent) {
			logger.warn(`Helper not running; dropped command ${command.cmd}.`);
		}
		return sent;
	}

	/** Runs the taskbar tap behaviour for an app (focus, minimise or cycle). */
	tapApp(group: AppGroup): void {
		const decision = decideTap(group, this.desktop.windows, this.desktop.foreground);
		if (decision.kind === "focus") {
			this.send({ cmd: "focus", id: decision.windowId });
		} else if (decision.kind === "minimize") {
			this.send({ cmd: "minimize", id: decision.windowId });
		}
	}

	/** Politely closes every window of an app (apps keep their own "save changes?" prompts). */
	closeApp(group: AppGroup): void {
		for (const window of group.windows) {
			this.send({ cmd: "close", id: window.id });
		}
	}

	/**
	 * Redraws all keys soon. Multiple calls within the delay are coalesced.
	 */
	scheduleRender(delayMs = 30): void {
		if (this.#renderTimer !== undefined) {
			if (delayMs > 0) {
				return;
			}
			clearTimeout(this.#renderTimer);
		}
		this.#renderTimer = setTimeout(() => {
			this.#renderTimer = undefined;
			for (const renderer of this.#renderers) {
				try {
					renderer.renderAll();
				} catch (error) {
					logger.error(`Render failed: ${String(error)}`);
				}
			}
		}, delayMs);
	}

	/**
	 * Sets a key image only when it differs from the last one sent, to avoid flooding the device.
	 */
	setImage(action: KeyAction<JsonObject>, svg: string): void {
		if (this.#lastImages.get(action.id) === svg) {
			return;
		}
		this.#lastImages.set(action.id, svg);
		action.setImage(svgDataUrl(svg)).catch((error: unknown) => logger.warn(`setImage failed: ${String(error)}`));
	}

	/** Forgets the cached image of a key that disappeared, so it is redrawn when it comes back. */
	forget(actionId: string): void {
		this.#lastImages.delete(actionId);
	}

	/**
	 * A status image to show instead of app keys while the helper is not usable,
	 * or `undefined` when it is running.
	 */
	statusImage(): string | undefined {
		switch (this.helper.status) {
			case "running":
				return undefined;
			case "unsupported":
				return renderMessageKey(["Windows", "only (for now)"]);
			case "missing":
				return renderMessageKey(["Helper", "missing"], "#f97316");
			case "restarting":
				return renderMessageKey(["Reconnecting…"]);
			default:
				return renderMessageKey(["Starting…"]);
		}
	}

	/**
	 * Open apps and their window titles for the blacklist picker in the settings panel.
	 * The panel greys out apps that are already blacklisted.
	 */
	#openAppsForSettings(): JsonObject[] {
		return this.desktop.groups().map((group) => ({
			key: group.appKey,
			name: group.appName,
			windows: group.windows.map((w) => w.title),
		}));
	}

	#applySettings(raw: GlobalSettings): void {
		this.settings = resolveGlobalSettings(raw);
		logger.debug(`Global settings: ${JSON.stringify(this.settings)}`);
		this.scheduleRender(0);
	}

	#onHelperEvent(event: HelperEvent): void {
		switch (event.type) {
			case "hello":
				logger.info(`Helper ${event.version} ready on ${event.platform}.`);
				this.send({ cmd: "refresh" });
				break;
			case "windows":
				this.desktop.update(event.foreground, event.windows);
				this.#updateAttentionTimer();
				this.scheduleRender();
				break;
			case "icon":
				this.#icons.set(normalisePath(event.appKey), event.png);
				this.scheduleRender();
				break;
			case "result":
				if (!event.ok) {
					logger.warn(`Helper command ${event.requestId} failed: ${event.message ?? "unknown error"}`);
				} else if (event.message) {
					logger.info(`Helper command ${event.requestId}: ${event.message}`);
				}
				break;
		}
	}

	#updateAttentionTimer(): void {
		const anyAttention = this.desktop.windows.some((w) => w.attention);
		if (anyAttention && this.#attentionTimer === undefined) {
			this.#attentionTimer = setInterval(() => {
				this.#attentionOn = !this.#attentionOn;
				this.scheduleRender(0);
			}, 600);
		} else if (!anyAttention && this.#attentionTimer !== undefined) {
			clearInterval(this.#attentionTimer);
			this.#attentionTimer = undefined;
			this.#attentionOn = true;
		}
	}
}

export const runtime = new Runtime();
