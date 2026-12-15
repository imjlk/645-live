/** Only the server can settle a session. This clock just bounds UI retries. */
export function createGenerationAdWait(
	read: () => Promise<number | undefined>,
	now = Date.now,
) {
	type Snapshot = { until: number; checking: boolean; offline: boolean };
	let snapshot: Snapshot | null = null;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let revision = 0;
	let nextCheck = 0;
	const observers = new Set<() => void>();
	const publish = (next: Snapshot | null) => {
		clearTimeout(timer);
		snapshot = next;
		if (next)
			timer = setTimeout(() => publish(null), Math.max(0, next.until - now()));
		for (const notify of observers) notify();
	};
	const delay = (ms?: number) =>
		ms && Number.isFinite(ms) && ms > 0 ? Math.min(ms, 300_000) : 0;
	async function check(conflict = false) {
		if (snapshot?.checking || (!conflict && (!snapshot || now() < nextCheck)))
			return;
		const token = ++revision;
		const until = snapshot?.until ?? now() + 15_000;
		nextCheck = now() + 2000;
		publish({ until, checking: true, offline: false });
		try {
			const ms = await read();
			if (token !== revision || !snapshot) return;
			// Older servers do not advertise a delay. Back off briefly on conflict.
			const remaining = ms === undefined ? 5000 : delay(ms);
			publish(
				remaining
					? { until: now() + remaining, checking: false, offline: false }
					: null,
			);
		} catch {
			if (token === revision && snapshot)
				publish({ until, checking: false, offline: true });
		}
	}
	return {
		subscribe(notify: () => void) {
			observers.add(notify);
			return () => observers.delete(notify);
		},
		getSnapshot: () => snapshot,
		blocked: () => !!snapshot && now() < snapshot.until,
		seed(ms?: number) {
			if (!revision && !snapshot && delay(ms)) {
				revision++;
				publish({ until: now() + delay(ms), checking: false, offline: false });
			}
		},
		check,
		dispose() {
			revision++;
			clearTimeout(timer);
			snapshot = null;
		},
	};
}
