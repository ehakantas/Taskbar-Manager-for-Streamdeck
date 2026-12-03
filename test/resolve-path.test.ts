import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { resolveVersionedPath } from "../src/util/resolve-path.ts";

function makeApp(root: string, folder: string, ageSeconds: number): string {
	mkdirSync(join(root, folder), { recursive: true });
	const exe = join(root, folder, "claude.exe");
	writeFileSync(exe, "");
	const time = Date.now() / 1000 - ageSeconds;
	utimesSync(exe, time, time);
	return exe;
}

test("an existing path is returned unchanged", () => {
	const root = mkdtempSync(join(tmpdir(), "tvm-"));
	const exe = makeApp(root, "app-1.0.0", 0);
	assert.equal(resolveVersionedPath(exe), exe);
});

test("a removed version folder resolves to the newest installed version", () => {
	const root = mkdtempSync(join(tmpdir(), "tvm-"));
	makeApp(root, "app-0.11.0", 100);
	const newest = makeApp(root, "app-0.12.1", 10);
	makeApp(root, "other-0.13.0", 0);
	assert.equal(resolveVersionedPath(join(root, "app-0.10.5", "claude.exe")), newest);
});

test("nothing to find leaves the path as it was", () => {
	const root = mkdtempSync(join(tmpdir(), "tvm-"));
	const missing = join(root, "app-0.10.5", "claude.exe");
	assert.equal(resolveVersionedPath(missing), missing);
});
