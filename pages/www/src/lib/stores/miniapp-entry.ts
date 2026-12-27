// A new placement can only appear on loads after the first UX week.
// Pass the server clock so a fast client clock cannot start it early.
export function storesEntryAvailable(now: number) {
	return now >= Date.parse("2027-01-03T06:00:00+09:00");
}

// The SDK issues an opaque URL. Never add a search query or a store identifier.
export function storesShareLink(value: string | undefined, fallback: string) {
	return value && /^https:\/\/minion\.toss\.im\/[A-Za-z0-9_-]+$/.test(value)
		? value
		: fallback;
}

export function storesEntryMeasurement(
	record: (
		event: "miniapp_banner_viewed" | "miniapp_entry_clicked",
		placement: "winning_stores",
		action?: "launch",
	) => void,
) {
	let seen = false;
	function view() {
		if (seen) return;
		seen = true;
		record("miniapp_banner_viewed", "winning_stores");
	}
	return {
		view,
		launch() {
			view();
			record("miniapp_entry_clicked", "winning_stores", "launch");
		},
	};
}
