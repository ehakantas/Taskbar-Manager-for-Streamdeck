/**
 * Key images, drawn as SVG and sent to Stream Deck as data URLs.
 * All keys are drawn on a 144 x 144 canvas (the @2x key size); Stream Deck scales them.
 */

const SIZE = 144;

export const COLORS = {
	background: "#16171b",
	backgroundEmpty: "#0d0e10",
	focus: "#3b82f6",
	attention: "#f97316",
	attentionDim: "#7c2d12",
	hold: "#ef4444",
	text: "#f4f4f5",
	textDim: "#71717a",
	badge: "#3b82f6",
	running: "#a1a1aa",
} as const;

export type AppKeyModel = {
	/** Base64 PNG of the app icon, if known. */
	iconPng?: string;
	/** App name shown under the icon (omitted when names are turned off). */
	label?: string;
	/** The app is in front. */
	focused?: boolean;
	/** The app asks for attention; `attentionOn` alternates to make it pulse. */
	attention?: boolean;
	attentionOn?: boolean;
	/** Number of windows; a badge is drawn when it is 2 or more. */
	windowCount?: number;
	/** Hold progress from 0 to 1; a red bar is drawn while holding. */
	holdProgress?: number;
	/** Draws a small dot under the icon (used by Pinned App keys for running apps). */
	runningDot?: boolean;
	/** Dims the icon (used by Pinned App keys for apps that are not running). */
	dimmed?: boolean;
};

/**
 * Wraps an SVG document as a data URL accepted by `setImage`.
 */
export function svgDataUrl(svg: string): string {
	return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/**
 * Escapes text for use inside SVG markup.
 */
export function escapeXml(value: string): string {
	return value.replace(/[<>&"']/g, (c) => {
		switch (c) {
			case "<":
				return "&lt;";
			case ">":
				return "&gt;";
			case "&":
				return "&amp;";
			case '"':
				return "&quot;";
			default:
				return "&apos;";
		}
	});
}

/**
 * Shortens a label to fit under the icon, adding an ellipsis when cut.
 */
export function truncateLabel(value: string, max = 11): string {
	const chars = [...value.trim()];
	if (chars.length <= max) {
		return chars.join("");
	}
	return `${chars
		.slice(0, max - 1)
		.join("")
		.trimEnd()}…`;
}

function svg(body: string): string {
	return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}">${body}</svg>`;
}

function text(value: string, x: number, y: number, size: number, fill: string = COLORS.text, weight = 600): string {
	return `<text x="${x}" y="${y}" font-family="Segoe UI, Arial, sans-serif" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="middle">${escapeXml(value)}</text>`;
}

function holdBar(progress: number | undefined): string {
	if (progress === undefined || progress <= 0) {
		return "";
	}
	const width = Math.round(SIZE * Math.min(1, progress));
	return `<rect x="0" y="${SIZE - 12}" width="${SIZE}" height="12" fill="#000" opacity="0.5"/><rect x="0" y="${SIZE - 12}" width="${width}" height="12" fill="${COLORS.hold}"/>`;
}

/**
 * Draws an app key: icon, optional name, focus ring, attention pulse, window badge and hold bar.
 */
export function renderAppKey(model: AppKeyModel): string {
	const parts: string[] = [];
	const background = model.attention ? (model.attentionOn ? COLORS.attention : COLORS.attentionDim) : COLORS.background;
	parts.push(`<rect width="${SIZE}" height="${SIZE}" rx="0" fill="${background}"/>`);

	const hasLabel = !!model.label;
	const iconSize = hasLabel ? 84 : 100;
	const iconX = (SIZE - iconSize) / 2;
	const iconY = hasLabel ? 14 : (SIZE - iconSize) / 2;
	const opacity = model.dimmed ? ` opacity="0.45"` : "";
	if (model.iconPng) {
		const href = `data:image/png;base64,${model.iconPng}`;
		parts.push(
			`<image x="${iconX}" y="${iconY}" width="${iconSize}" height="${iconSize}" href="${href}" xlink:href="${href}" preserveAspectRatio="xMidYMid meet"${opacity}/>`,
		);
	} else {
		// Placeholder: rounded square with the first letter of the name.
		const letter = escapeXml([...(model.label ?? "?").trim()][0]?.toUpperCase() ?? "?");
		parts.push(
			`<rect x="${iconX + 8}" y="${iconY + 8}" width="${iconSize - 16}" height="${iconSize - 16}" rx="16" fill="#3f3f46"${opacity}/>`,
		);
		parts.push(text(letter, SIZE / 2, iconY + iconSize / 2 + 16, 44, COLORS.text, 700));
	}

	if (hasLabel) {
		parts.push(text(truncateLabel(model.label!), SIZE / 2, 128, 19, model.dimmed ? COLORS.textDim : COLORS.text));
	}

	if (model.runningDot) {
		const y = hasLabel ? 104 : 136;
		parts.push(`<circle cx="${SIZE / 2}" cy="${y}" r="4" fill="${COLORS.running}"/>`);
	}

	if (model.windowCount !== undefined && model.windowCount >= 2) {
		const label = model.windowCount > 9 ? "9+" : String(model.windowCount);
		parts.push(`<circle cx="120" cy="24" r="18" fill="${COLORS.badge}" stroke="${COLORS.background}" stroke-width="3"/>`);
		parts.push(text(label, 120, 31, 20, "#fff", 700));
	}

	if (model.focused) {
		parts.push(`<rect x="4" y="4" width="${SIZE - 8}" height="${SIZE - 8}" rx="14" fill="none" stroke="${COLORS.focus}" stroke-width="8"/>`);
	}

	parts.push(holdBar(model.holdProgress));
	return svg(parts.join(""));
}

/**
 * Draws an empty Open App slot.
 */
export function renderEmptyKey(): string {
	return svg(`<rect width="${SIZE}" height="${SIZE}" fill="${COLORS.backgroundEmpty}"/>`);
}

/**
 * Draws a key that shows a short status message (for example when the helper is not running).
 */
export function renderMessageKey(lines: string[], color: string = COLORS.textDim): string {
	const lineHeight = 24;
	const startY = SIZE / 2 - ((lines.length - 1) * lineHeight) / 2 + 7;
	const body = lines.map((line, i) => text(line, SIZE / 2, startY + i * lineHeight, 20, color)).join("");
	return svg(`<rect width="${SIZE}" height="${SIZE}" fill="${COLORS.backgroundEmpty}"/>${body}`);
}

/**
 * Draws an empty Pinned App key that invites the user to pin an app.
 */
export function renderPinPrompt(): string {
	const plus = `<path d="M72 34v52M46 60h52" stroke="${COLORS.textDim}" stroke-width="8" stroke-linecap="round"/>`;
	return svg(
		`<rect width="${SIZE}" height="${SIZE}" fill="${COLORS.backgroundEmpty}"/><rect x="18" y="12" width="108" height="96" rx="18" fill="none" stroke="#3f3f46" stroke-width="4" stroke-dasharray="10 8"/>${plus}${text("Tap to pin", SIZE / 2, 132, 18, COLORS.textDim)}`,
	);
}

/**
 * Draws the Close All key.
 */
export function renderCloseAllKey(holdProgress?: number, hint?: string): string {
	const icon =
		`<rect x="34" y="18" width="76" height="62" rx="10" fill="none" stroke="${COLORS.text}" stroke-width="6"/>` +
		`<rect x="44" y="28" width="76" height="62" rx="10" fill="${COLORS.background}" stroke="${COLORS.text}" stroke-width="6"/>` +
		`<path d="M70 47l24 24M94 47l-24 24" stroke="${COLORS.hold}" stroke-width="7" stroke-linecap="round"/>`;
	const label = hint ?? "Close all";
	return svg(
		`<rect width="${SIZE}" height="${SIZE}" fill="${COLORS.background}"/>${icon}${text(label, SIZE / 2, 124, 19)}${holdBar(holdProgress)}`,
	);
}

/**
 * Draws the page key: arrow plus "current / total".
 */
export function renderPageKey(page: number, pages: number): string {
	const active = pages > 1;
	const color = active ? COLORS.text : COLORS.textDim;
	const arrow = `<path d="M54 30l30 30-30 30" fill="none" stroke="${color}" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/>`;
	return svg(
		`<rect width="${SIZE}" height="${SIZE}" fill="${COLORS.background}"/>${arrow}${text(`${page + 1} / ${pages}`, SIZE / 2, 126, 22, color)}`,
	);
}
