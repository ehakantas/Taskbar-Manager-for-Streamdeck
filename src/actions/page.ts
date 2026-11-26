import {
	action,
	type KeyDownEvent,
	type KeyUpEvent,
	SingletonAction,
	type WillAppearEvent,
	type WillDisappearEvent,
} from "@elgato/streamdeck";

import { DEFAULT_HOLD_MS } from "../model/settings.ts";
import { pageCount } from "../model/slots.ts";
import { renderPageKey } from "../render/key-image.ts";
import { runtime } from "../runtime.ts";
import { HoldTracker } from "../util/hold.ts";

type PageSettings = Record<string, never>;

/**
 * "Next Page" key: pages through open apps when there are more apps than Open App keys.
 * Tap for the next page (wrapping around), hold to go back one page.
 */
@action({ UUID: "com.taskviewmanager.plugin.page" })
export class PageAction extends SingletonAction<PageSettings> {
	readonly #holds = new Map<string, HoldTracker>();

	constructor() {
		super();
		runtime.registerRenderer(this);
	}

	override onWillAppear(ev: WillAppearEvent<PageSettings>): void {
		runtime.forget(ev.action.id);
		runtime.scheduleRender();
	}

	override onWillDisappear(ev: WillDisappearEvent<PageSettings>): void {
		this.#holds.get(ev.action.id)?.cancel();
		this.#holds.delete(ev.action.id);
		runtime.forget(ev.action.id);
	}

	override onKeyDown(ev: KeyDownEvent<PageSettings>): void {
		const deviceId = ev.action.device.id;
		let tracker = this.#holds.get(ev.action.id);
		if (!tracker) {
			tracker = new HoldTracker({
				onTap: () => this.#turn(deviceId, +1),
				onHold: () => this.#turn(deviceId, -1),
			});
			this.#holds.set(ev.action.id, tracker);
		}
		tracker.press(DEFAULT_HOLD_MS);
	}

	override onKeyUp(ev: KeyUpEvent<PageSettings>): void {
		this.#holds.get(ev.action.id)?.release();
	}

	renderAll(): void {
		const items = runtime.openAppGroups().length;
		for (const instance of this.actions) {
			if (!instance.isKey()) {
				continue;
			}
			const deviceId = instance.device.id;
			const pages = pageCount(items, runtime.slotCount(deviceId));
			runtime.setImage(instance, renderPageKey(Math.min(runtime.page(deviceId), pages - 1), pages));
		}
	}

	#turn(deviceId: string, delta: number): void {
		const pages = pageCount(runtime.openAppGroups().length, runtime.slotCount(deviceId));
		const next = (((runtime.page(deviceId) + delta) % pages) + pages) % pages;
		runtime.setPage(deviceId, next);
	}
}
