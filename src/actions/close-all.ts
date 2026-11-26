import {
	action,
	type DidReceiveSettingsEvent,
	type KeyDownEvent,
	type KeyUpEvent,
	SingletonAction,
	type WillAppearEvent,
	type WillDisappearEvent,
} from "@elgato/streamdeck";

import { appMatchesList, normalisePath, parseAppList } from "../model/settings.ts";
import { renderCloseAllKey } from "../render/key-image.ts";
import { runtime } from "../runtime.ts";
import { HoldTracker } from "../util/hold.ts";

type CloseAllSettings = {
	/** Apps that Close All leaves open, one executable name or path per line. */
	exclude?: string;
	/** Leave the app you were last using open ("close all others"). */
	keepFocused?: boolean;
};

/** How long Close All must be held at minimum, regardless of the global hold setting. */
const MIN_CLOSE_ALL_HOLD_MS = 1200;

/**
 * "Close All" key: hold to politely close every open app (apps still ask to save).
 * Stream Deck, hidden apps and the exclusion list are never closed. A tap only shows a hint.
 */
@action({ UUID: "com.taskviewmanager.plugin.close-all" })
export class CloseAllAction extends SingletonAction<CloseAllSettings> {
	readonly #settings = new Map<string, CloseAllSettings>();
	readonly #holds = new Map<string, HoldTracker>();
	readonly #holdProgress = new Map<string, number>();
	readonly #hintUntil = new Map<string, number>();

	constructor() {
		super();
		runtime.registerRenderer(this);
	}

	override onWillAppear(ev: WillAppearEvent<CloseAllSettings>): void {
		this.#settings.set(ev.action.id, ev.payload.settings);
		runtime.forget(ev.action.id);
		runtime.scheduleRender();
	}

	override onWillDisappear(ev: WillDisappearEvent<CloseAllSettings>): void {
		this.#settings.delete(ev.action.id);
		this.#holds.get(ev.action.id)?.cancel();
		this.#holds.delete(ev.action.id);
		runtime.forget(ev.action.id);
	}

	override onDidReceiveSettings(ev: DidReceiveSettingsEvent<CloseAllSettings>): void {
		this.#settings.set(ev.action.id, ev.payload.settings);
	}

	override onKeyDown(ev: KeyDownEvent<CloseAllSettings>): void {
		this.#settings.set(ev.action.id, ev.payload.settings);
		this.#tracker(ev.action.id).press(Math.max(MIN_CLOSE_ALL_HOLD_MS, runtime.settings.holdMs));
	}

	override onKeyUp(ev: KeyUpEvent<CloseAllSettings>): void {
		this.#holds.get(ev.action.id)?.release();
	}

	renderAll(): void {
		const now = Date.now();
		for (const instance of this.actions) {
			if (!instance.isKey()) {
				continue;
			}
			const hint = (this.#hintUntil.get(instance.id) ?? 0) > now ? "Hold to close" : undefined;
			runtime.setImage(instance, renderCloseAllKey(this.#holdProgress.get(instance.id), hint));
		}
	}

	#closeAll(actionId: string): void {
		const settings = this.#settings.get(actionId) ?? {};
		const exclude = [...parseAppList(settings.exclude), ...runtime.settings.hiddenApps];
		const keep = settings.keepFocused ? runtime.desktop.lastForegroundApp : undefined;
		const keepKey = keep ? normalisePath(keep) : undefined;
		let closed = 0;
		for (const group of runtime.desktop.groups()) {
			if (runtime.isProtectedApp(group.appKey) || appMatchesList(group.appKey, exclude) || group.key === keepKey) {
				continue;
			}
			runtime.closeApp(group);
			closed++;
		}
		runtime.log(`Close All: closing ${closed} app(s).`);
	}

	#tracker(actionId: string): HoldTracker {
		let tracker = this.#holds.get(actionId);
		if (!tracker) {
			tracker = new HoldTracker({
				onTap: () => {
					this.#hintUntil.set(actionId, Date.now() + 1500);
					runtime.scheduleRender(0);
					setTimeout(() => runtime.scheduleRender(0), 1600);
				},
				onHold: () => this.#closeAll(actionId),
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
