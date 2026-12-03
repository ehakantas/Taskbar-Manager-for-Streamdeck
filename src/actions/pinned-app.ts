import {
	action,
	type DidReceiveSettingsEvent,
	type KeyDownEvent,
	type KeyUpEvent,
	SingletonAction,
	type WillAppearEvent,
	type WillDisappearEvent,
} from "@elgato/streamdeck";

import { type KeySettings, baseName, cleanPickedPath, normalisePath } from "../model/settings.ts";
import { renderAppKey, renderPinPrompt } from "../render/key-image.ts";
import { runtime } from "../runtime.ts";
import { HoldTracker } from "../util/hold.ts";
import { resolveVersionedPath } from "../util/resolve-path.ts";

type PinnedAppSettings = KeySettings & {
	/** Full path of the app's executable (or anything ShellExecute can open). */
	path?: string;
	/** App name remembered when the app was picked (shown while it is not running). */
	name?: string;
	/** Optional label shown instead of the app name. */
	label?: string;
};

/**
 * "Pinned App" key: always shows one app. Tap launches it when closed, or behaves like an
 * Open App key when it is running. Tapping an empty key pins the app you were just using.
 */
@action({ UUID: "com.taskviewmanager.plugin.pinned-app" })
export class PinnedAppAction extends SingletonAction<PinnedAppSettings> {
	readonly #settings = new Map<string, PinnedAppSettings>();
	readonly #holds = new Map<string, HoldTracker>();
	readonly #holdProgress = new Map<string, number>();
	/** Pinned paths already checked on disk (pinned path -> current path), so the disk is read once. */
	readonly #resolved = new Map<string, string>();

	constructor() {
		super();
		runtime.registerRenderer(this);
		runtime.setPinnedProvider(() =>
			[...this.#settings.values()].map((s) => cleanPickedPath(s.path)).filter((p): p is string => !!p),
		);
	}

	override onWillAppear(ev: WillAppearEvent<PinnedAppSettings>): void {
		this.#settings.set(ev.action.id, ev.payload.settings);
		runtime.forget(ev.action.id);
		runtime.scheduleRender();
	}

	override onWillDisappear(ev: WillDisappearEvent<PinnedAppSettings>): void {
		this.#settings.delete(ev.action.id);
		this.#holds.get(ev.action.id)?.cancel();
		this.#holds.delete(ev.action.id);
		this.#holdProgress.delete(ev.action.id);
		runtime.forget(ev.action.id);
		runtime.scheduleRender();
	}

	override onDidReceiveSettings(ev: DidReceiveSettingsEvent<PinnedAppSettings>): void {
		this.#settings.set(ev.action.id, ev.payload.settings);
		runtime.scheduleRender(0);
	}

	override async onKeyDown(ev: KeyDownEvent<PinnedAppSettings>): Promise<void> {
		this.#settings.set(ev.action.id, ev.payload.settings);
		const path = cleanPickedPath(ev.payload.settings.path);
		if (!path) {
			// Empty key: pin the app the user was last using.
			const last = runtime.desktop.lastForegroundApp;
			if (last && ev.action.isKey()) {
				const name = runtime.desktop.group(last)?.appName;
				const settings: PinnedAppSettings = { ...ev.payload.settings, path: last, ...(name ? { name } : {}) };
				this.#settings.set(ev.action.id, settings);
				await ev.action.setSettings(settings);
				await ev.action.showOk();
				runtime.scheduleRender(0);
			} else if (ev.action.isKey()) {
				await ev.action.showAlert();
			}
			return;
		}
		this.#tracker(ev.action.id).press(runtime.keySettings(ev.payload.settings).holdMs);
	}

	override onKeyUp(ev: KeyUpEvent<PinnedAppSettings>): void {
		this.#holds.get(ev.action.id)?.release();
	}

	/**
	 * Redraws every visible Pinned App key.
	 */
	renderAll(): void {
		const status = runtime.statusImage();
		for (const instance of this.actions) {
			if (!instance.isKey()) {
				continue;
			}
			const settings = this.#settings.get(instance.id) ?? {};
			const path = cleanPickedPath(settings.path);
			if (!path) {
				runtime.setImage(instance, renderPinPrompt());
				continue;
			}
			if (status) {
				runtime.setImage(instance, status);
				continue;
			}
			const group = runtime.desktop.group(path);
			if (this.#followUpdate(instance, settings, path, group?.appKey)) {
				continue; // Settings changed; the next render draws the key.
			}
			const fallbackName = baseName(path).replace(/\.(exe|lnk)$/i, "");
			const name = settings.label?.trim() || group?.appName || settings.name?.trim() || fallbackName;
			runtime.setImage(
				instance,
				renderAppKey({
					iconPng: runtime.icon(group?.appKey ?? path),
					label: runtime.keySettings(settings).showNames ? name : undefined,
					focused: group?.focused,
					attention: group?.attention,
					attentionOn: runtime.attentionOn,
					windowCount: group?.windows.length,
					runningDot: !!group,
					dimmed: !group,
					holdProgress: this.#holdProgress.get(instance.id),
				}),
			);
		}
	}

	/**
	 * Keeps a pin working after the app updates itself into a new versioned folder
	 * (for example Claude's `app-0.10.5` becoming `app-0.11.2`). If the running app's path or the
	 * newest version on disk differs from the pinned path only by version numbers, the key's
	 * setting is updated to the new path. Returns true when the settings were changed.
	 */
	#followUpdate(
		instance: { id: string; setSettings(value: PinnedAppSettings): Promise<void> },
		settings: PinnedAppSettings,
		path: string,
		runningAppKey: string | undefined,
	): boolean {
		let current: string | undefined;
		if (runningAppKey && !runningAppKey.includes("|") && /[\\/]/.test(runningAppKey)) {
			current = runningAppKey;
		} else if (!runningAppKey) {
			let resolved = this.#resolved.get(path);
			if (resolved === undefined) {
				resolved = resolveVersionedPath(path);
				this.#resolved.set(path, resolved);
			}
			current = resolved;
		}
		if (!current || normalisePath(current) === normalisePath(path)) {
			return false;
		}
		const updated: PinnedAppSettings = { ...settings, path: current };
		this.#settings.set(instance.id, updated);
		instance.setSettings(updated).catch(() => undefined);
		runtime.log("Pinned app moved to a new version folder; pin updated.");
		runtime.scheduleRender(0);
		return true;
	}

	#tracker(actionId: string): HoldTracker {
		let tracker = this.#holds.get(actionId);
		if (!tracker) {
			tracker = new HoldTracker({
				onTap: () => {
					const settings = this.#settings.get(actionId) ?? {};
					const path = cleanPickedPath(settings.path);
					if (!path) {
						return;
					}
					const group = runtime.desktop.group(path);
					if (group) {
						runtime.tapApp(group);
					} else {
						runtime.send({ cmd: "launch", path: resolveVersionedPath(path) });
					}
				},
				onHold: () => {
					const path = cleanPickedPath(this.#settings.get(actionId)?.path);
					const group = path ? runtime.desktop.group(path) : undefined;
					if (group) {
						runtime.closeApp(group);
					}
				},
				onProgress: (progress) => {
					if (progress > 0) {
						this.#holdProgress.set(actionId, progress);
					} else {
						this.#holdProgress.delete(actionId);
					}
					runtime.scheduleRender(0);
				},
			});
			this.#holds.set(actionId, tracker);
		}
		return tracker;
	}
}
