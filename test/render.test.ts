import assert from "node:assert/strict";
import { test } from "node:test";

import { escapeXml, renderAppKey, svgDataUrl, truncateLabel } from "../src/render/key-image.ts";

test("labels are escaped and truncated", () => {
	assert.equal(escapeXml(`<a & "b">`), "&lt;a &amp; &quot;b&quot;&gt;");
	assert.equal(truncateLabel("Visual Studio Code"), "Visual Stu…");
	assert.equal(truncateLabel("Edge"), "Edge");
});

test("app keys draw badge, focus ring and hold bar only when needed", () => {
	const plain = renderAppKey({ label: "Notepad" });
	assert.ok(!plain.includes("stroke-width=\"8\""));
	assert.ok(!plain.includes("9+"));

	const busy = renderAppKey({ label: "Chrome", focused: true, windowCount: 12, holdProgress: 0.5, iconPng: "AAAA" });
	assert.ok(busy.includes("stroke-width=\"8\""));
	assert.ok(busy.includes(">9+<"));
	assert.ok(busy.includes("width=\"72\""));
	assert.ok(busy.includes("data:image/png;base64,AAAA"));
});

test("svg data urls are URI-encoded", () => {
	assert.ok(svgDataUrl("<svg/>").startsWith("data:image/svg+xml,%3Csvg"));
});
