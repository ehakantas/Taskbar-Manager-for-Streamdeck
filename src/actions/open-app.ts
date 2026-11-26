import {
	action,
	type DidReceiveSettingsEvent,
	type KeyAction,
	type KeyDownEvent,
	type KeyUpEvent,
	SingletonAction,
	type WillAppearEvent,
	type WillDisappearEvent,
} from "@elgato/streamdeck";

import type { AppGroup } from "../model/desktop.ts";
import type { KeySettings } from "../model/settings.ts";
import { type SlotKey, assignSlots, clampPage, itemIndexForSlot } from "../model/slots.ts";
import { renderAppKey, renderEmptyKey, renderMessageKey } from "../render/key-image.ts";
import { runtime } from "../runtime.ts";
import { HoldTracker } from "../util/hold.ts";

type OpenAppSettings = KeySettings;

/**
 * "Open App" key. Every Open App key on a device is one slot; slots are filled with the
 * open apps in taskbar order, reading the keys row by row. Tap to switch/minimise, hold to close.
 */
@action({ UUID: "com.taskviewmanager.plugin.open-app" })
export class OpenAppAction extends SingletonAction<OpenAppSettings> {
	readonly #holds = new Map<string, HoldTracker>();
	readonly #holdProgress = new Map<string, number>();
	/** The app a key showed when it was pressed, so a hold closes that app even if the list shifts. */
	readonly #pressedApp = new Map<string, string>();
	/** Each key's own settings. */
	readonly #settings = new Map<string, OpenAppSettings>();

	constructor() {
		super();
		runtime.registerRenderer(this);
		runtime.setSlotCountProvider((deviceId) => this.#slotKeys(deviceId).length);
	}

	override onWillAppear(ev: WillAppearEvent<OpenAppSettings>): void {
		this.#settings.set(ev.action.id, ev.payload.settings);
		runtime.forget(ev.action.id);
		runtime.scheduleRender();
	}

	override onWillDisappear(ev: WillDisappearEvent<OpenAppSettings>): void {
		this.#holds.get(ev.action.id)?.cancel();
		this.#holds.delete(ev.action.id);
		this.#holdProgress.delete(ev.action.id);
		this.#settings.delete(ev.action.id);
		runtime.forget(ev.action.id);
		runtime.scheduleRender();
	}

	override onDidReceiveSettings(ev: DidReceiveSettingsEvent<OpenAppSettings>): void {
		this.#settings.set(ev.action.id, ev.payload.settings);
		runtime.scheduleRender(0);
	}

	override onKeyDown(ev: KeyDownEvent<OpenAppSettings>): void {
		const group = this.#groupFor(ev.action.id, ev.action.device.id);
		if (!group) {
			return;
		}
		this.#settings.set(ev.action.id, ev.payload.settings);
		this.#pressedApp.set(ev.action.id, group.key);
		this.#tracker(ev.action.id).press(runtime.keySettings(ev.payload.settings).holdMs);
	}

	override onKeyUp(ev: KeyUpEvent<OpenAppSettings>): void {
		this.#holds.get(ev.action.id)?.release();
	}

	/**
	 * Redraws every visible Open App key.
	 */
	renderAll(): void {
		const status = runtime.statusImage();
		const groups = runtime.openAppGroups();
		const devices = new Set<string>();
		for (const instance of this.actions) {
			if (!instance.isKey()) {
				continue;
			}
			if (instance.isInMultiAction()) {
				runtime.setImage(instance, renderMessageKey(["Not in", "multi-action"]));
				continue;
			}
			devices.add(instance.device.id);
		}

		for (const deviceId of devices) {
			const keys = this.#slotKeys(deviceId);
			const slots = assignSlots(keys);
			const page = clampPage(runtime.page(deviceId), groups.length, keys.length);
			if (page !== runtime.page(deviceId)) {
				runtime.setPage(deviceId, page);
			}
			for (const instance of this.actions) {
				if (!instance.isKey() || instance.device.id !== deviceId || instance.isInMultiAction()) {
					continue;
				}
				if (status) {
					runtime.setImage(instance, status);
					continue;
				}
				const slot = slots.get(instance.id);
				const index = slot === undefined ? undefined : itemIndexForSlot(slot, page, keys.length, groups.length);
				const group = index === undefined ? undefined : groups[index];
				runtime.setImage(instance, group ? this.#renderGroup(instance.id, group) : renderEmptyKey());
			}
		}
	}

	#renderGroup(actionId: string, group: AppGroup): string {
		return renderAppKey({
			iconPng: runtime.icon(group.appKey),
			label: runtime.keySettings(this.#settings.get(actionId)).showNames ? group.appName : undefined,
			focused: group.focused,
			attention: group.attention,
			attentionOn: runtime.attentionOn,
			windowCount: group.windows.length,
			holdProgress: this.#holdProgress.get(actionId),
		});
	}

	/** Visible, positioned Open App keys on a device. */
	#slotKeys(deviceId: string): SlotKey[] {
		const keys: SlotKey[] = [];
		for (const instance of this.actions) {
			if (!instance.isKey() || instance.device.id !== deviceId || instance.isInMultiAction()) {
				continue;
			}
			const coordinates = (instance as KeyAction<OpenAppSettings>).coordinates;
			if (coordinates) {
				keys.push({ id: instance.id, deviceId, row: coordinates.row, column: coordinates.column });
			}
		}
		return keys;
	}

	/** The app currently shown on a key. */
	#groupFor(actionId: string, deviceId: string): AppGroup | undefined {
		if (runtime.statusImage()) {
			return undefined;
		}
		const keys = this.#slotKeys(deviceId);
		const slot = assignSlots(keys).get(actionId);
		if (slot === undefined) {
			return undefined;
		}
		const groups = runtime.openAppGroups();
		const page = clampPage(runtime.page(deviceId), groups.length, keys.length);
		const index = itemIndexForSlot(slot, page, keys.length, groups.length);
		return index === undefined ? undefined : groups[index];
	}

	#tracker(actionId: string): HoldTracker {
		let tracker = this.#holds.get(actionId);
		if (!tracker) {
			const findPressed = () => {
				const key = this.#pressedApp.get(actionId);
				return key ? runtime.desktop.groups().find((g) => g.key === key) : undefined;
			};
			tracker = new HoldTracker({
				onTap: () => {
					const group = findPressed();
					if (group) {
						runtime.tapApp(group);
					}
				},
				onHold: () => {
					const group = findPressed();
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
