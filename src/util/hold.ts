/**
 * Tells taps and holds apart for one key, and reports hold progress so the key can draw it.
 *
 * - `press()` on key down starts the hold timer.
 * - If the key is held for `durationMs`, `onHold` fires once (while the key is still down).
 * - `release()` on key up fires `onTap` unless the hold already fired.
 */
export type HoldCallbacks = {
	onTap: () => void;
	onHold: () => void;
	/** Called about every `tickMs` with progress 0..1 while held, and with 0 when it ends. */
	onProgress?: (progress: number) => void;
};

export class HoldTracker {
	#startedAt: number | undefined;
	#timer: ReturnType<typeof setInterval> | undefined;
	#fired = false;
	readonly #callbacks: HoldCallbacks;
	readonly #tickMs: number;
	readonly #now: () => number;

	constructor(callbacks: HoldCallbacks, tickMs = 60, now: () => number = Date.now) {
		this.#callbacks = callbacks;
		this.#tickMs = tickMs;
		this.#now = now;
	}

	/** True while the key is down. */
	get isPressed(): boolean {
		return this.#startedAt !== undefined;
	}

	press(durationMs: number): void {
		this.#stopTimer();
		this.#startedAt = this.#now();
		this.#fired = false;
		// Show nothing for the first 150 ms so plain taps do not flash a bar.
		const graceMs = Math.min(150, durationMs / 3);
		this.#timer = setInterval(() => {
			if (this.#startedAt === undefined || this.#fired) {
				return;
			}
			const elapsed = this.#now() - this.#startedAt;
			if (elapsed >= durationMs) {
				this.#fired = true;
				this.#stopTimer();
				this.#callbacks.onProgress?.(0);
				this.#callbacks.onHold();
				return;
			}
			if (elapsed >= graceMs) {
				this.#callbacks.onProgress?.(elapsed / durationMs);
			}
		}, this.#tickMs);
	}

	release(): void {
		if (this.#startedAt === undefined) {
			return;
		}
		const fired = this.#fired;
		this.#startedAt = undefined;
		this.#stopTimer();
		if (!fired) {
			this.#callbacks.onProgress?.(0);
			this.#callbacks.onTap();
		}
	}

	/** Cancels without firing anything (for example when the key disappears). */
	cancel(): void {
		const wasActive = this.#startedAt !== undefined && !this.#fired;
		this.#startedAt = undefined;
		this.#stopTimer();
		if (wasActive) {
			this.#callbacks.onProgress?.(0);
		}
	}

	#stopTimer(): void {
		if (this.#timer !== undefined) {
			clearInterval(this.#timer);
			this.#timer = undefined;
		}
	}
}
