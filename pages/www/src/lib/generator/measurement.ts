import { type Entry, firstSaveForBatch, generatorEntry } from "./entry";

type Send = (name: string, fields: Record<string, string | number>) => void;
type Source = ReturnType<typeof generatorEntry>;
export type PublishOutcome =
	| "created"
	| "recovered"
	| "pending"
	| "failed"
	| "skipped";

function emit(
	send: Send,
	name: string,
	entry: Source,
	fields: Record<string, string | number> = {},
) {
	try {
		send(name, { entry, generator_schema: "web_v2", ...fields });
	} catch {
		// Optional analytics must never affect generation or local saves.
	}
}

export function entryExposure(send: Send, entry: Entry) {
	let viewed = false;
	const view = () => {
		if (viewed) return;
		viewed = true;
		emit(send, "generator_entry_viewed", entry);
	};
	return {
		view,
		click() {
			view();
			emit(send, "generator_entry_clicked", entry);
		},
	};
}

// Only use these random, in-memory attempt IDs for event correlation. Never
// forward API request IDs, result IDs, numbers, URL parameters or error text.
export function generatorMeasurement(send: Send) {
	let entry: Source = "other";
	let pending: { request: string; entry: Source; attempt: string } | undefined;
	let saved: ((id: number) => void) | undefined;
	function begin(request?: string) {
		const previous =
			request && request === pending?.request ? pending : undefined;
		const source = previous?.entry ?? (request ? "other" : entry);
		const attempt =
			previous?.attempt ?? Math.random().toString(36).slice(2, 14);
		const event = (name: string, fields: Record<string, number> = {}) =>
			emit(send, name, source, { attempt_id: attempt, ...fields });
		event(request ? "generate_retry" : "generate_started");
		let finished = false;
		return (
			status: PublishOutcome,
			results: { id: number }[],
			pendingRequest?: string,
			counts?: {
				filter_count: number;
				included_count: number;
				excluded_count: number;
			},
		) => {
			if (finished) return;
			finished = true;
			pending = undefined;
			if (status === "pending" && pendingRequest)
				pending = { request: pendingRequest, entry: source, attempt };
			if (status === "created" || status === "recovered") {
				const firstSave = firstSaveForBatch(results);
				saved = (id) => {
					if (firstSave(id))
						event("generate_saved", {
							recovered: status === "recovered" ? 1 : 0,
						});
				};
				event(
					status === "created" ? "generate_complete" : "generate_recovered",
					{
						count: results.length,
						...(status === "created" ? counts : undefined),
					},
				);
			} else {
				event(
					status === "pending"
						? "generate_unconfirmed"
						: status === "skipped"
							? "generate_skipped"
							: "generate_failed",
				);
			}
		};
	}
	return {
		open(raw: string | null) {
			entry = generatorEntry(raw);
			emit(send, "generator_opened", entry);
		},
		begin,
		save(id: number) {
			saved?.(id);
		},
	};
}
