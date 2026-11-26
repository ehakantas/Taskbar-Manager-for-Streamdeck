import assert from "node:assert/strict";
import { test } from "node:test";

import { assignSlots, clampPage, itemIndexForSlot, pageCount } from "../src/model/slots.ts";

test("slots follow reading order", () => {
	const slots = assignSlots([
		{ id: "c", deviceId: "d", row: 1, column: 0 },
		{ id: "b", deviceId: "d", row: 0, column: 4 },
		{ id: "a", deviceId: "d", row: 0, column: 1 },
	]);
	assert.equal(slots.get("a"), 0);
	assert.equal(slots.get("b"), 1);
	assert.equal(slots.get("c"), 2);
});

test("paging maps slots to items", () => {
	assert.equal(pageCount(0, 5), 1);
	assert.equal(pageCount(11, 5), 3);
	assert.equal(itemIndexForSlot(0, 2, 5, 11), 10);
	assert.equal(itemIndexForSlot(1, 2, 5, 11), undefined);
	assert.equal(clampPage(5, 11, 5), 2);
	assert.equal(clampPage(-1, 11, 5), 0);
});
