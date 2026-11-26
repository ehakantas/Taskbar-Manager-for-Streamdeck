/** A visible Open App key, identified by its action instance id. */
export type SlotKey = {
	id: string;
	deviceId: string;
	row: number;
	column: number;
};

/**
 * Orders the Open App keys of one device in reading order (row by row, left to right)
 * and returns a map from action id to slot index.
 */
export function assignSlots(keys: readonly SlotKey[]): Map<string, number> {
	const sorted = [...keys].sort((a, b) => a.row - b.row || a.column - b.column || a.id.localeCompare(b.id));
	return new Map(sorted.map((key, index) => [key.id, index]));
}

/**
 * Number of pages needed to show `itemCount` items on `slotCount` keys. Always at least 1.
 */
export function pageCount(itemCount: number, slotCount: number): number {
	if (slotCount <= 0) {
		return 1;
	}
	return Math.max(1, Math.ceil(itemCount / slotCount));
}

/**
 * Index of the item shown on a slot, or `undefined` when the slot is empty.
 */
export function itemIndexForSlot(slot: number, page: number, slotCount: number, itemCount: number): number | undefined {
	const index = page * slotCount + slot;
	return index < itemCount ? index : undefined;
}

/**
 * Clamps a page number into range (used when apps close and pages disappear).
 */
export function clampPage(page: number, itemCount: number, slotCount: number): number {
	const pages = pageCount(itemCount, slotCount);
	return Math.min(Math.max(0, page), pages - 1);
}
