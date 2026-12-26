import {
	compareDraw,
	type Draw,
	EMPTY_OPTIONS,
	type Generation,
	type GenerationOptions,
	type SavedCombination,
} from "@645/lotto-core";
import { generationOptionsError } from "./generation-options";

export type Preferences = { options: GenerationOptions; liveColumns: 5 | 9 };
export const DEFAULT_PREFERENCES: Preferences = {
	options: EMPTY_OPTIONS,
	liveColumns: 5,
};
export function normalizePreferences(value: unknown): Preferences | null {
	const p = value as Preferences | null;
	if (
		!p ||
		!p.options ||
		!Array.isArray(p.options.fixed) ||
		!Array.isArray(p.options.excluded) ||
		generationOptionsError(p.options)
	)
		return null;
	return { options: p.options, liveColumns: p.liveColumns === 9 ? 9 : 5 };
}
export const RECENT_LIMIT = 10;
export function rememberGeneration(
	items: Generation[],
	next: Generation,
): Generation[] {
	return [next, ...items.filter((item) => item.id !== next.id)].slice(
		0,
		RECENT_LIMIT,
	);
}
export type SavedFilter = "all" | "waiting" | "ready";
export function savedRounds(
	items: SavedCombination[],
	results: Record<number, Draw>,
	filter: SavedFilter,
	latestDrawRound: number | null,
) {
	const rounds = [...new Set(items.map((item) => item.round))].sort(
		(a, b) => b - a,
	);
	return rounds.filter((round) => {
		if (filter === "all") return true;
		const published =
			!!results[round] ||
			(latestDrawRound !== null && round <= latestDrawRound);
		return filter === "ready"
			? published
			: !published && latestDrawRound !== null;
	});
}
export function savedSummary(items: SavedCombination[], draw: Draw) {
	const rankCounts = [0, 0, 0, 0, 0, 0];
	let bestMatches = 0;
	for (const item of items) {
		if (item.round !== draw.round) continue;
		const result = compareDraw(item.numbers, draw);
		bestMatches = Math.max(bestMatches, result.matches.length);
		rankCounts[result.rank ?? 0]++;
	}
	return {
		total: rankCounts.reduce((a, b) => a + b, 0),
		rankCounts,
		bestMatches,
	};
}
export function actionArea(name: string) {
	if (name === "feature-ad") return "feature";
	if (
		name.includes("promotion") ||
		name.includes("attendance") ||
		name === "checkIn"
	)
		return "attendance";
	if (name === "notifications" || name === "save" || name.startsWith("remove"))
		return "saved";
	if (name === "report" || name === "unlock-report") return "report";
	if (name === "withdraw") return "settings";
	return "make";
}

/** Merge only edited preferences after a successful storage read. */
export function createPreferencesStore(
	storage: {
		getItem(key: string): Promise<string | null> | string | null;
		setItem(key: string, value: string): Promise<void> | void;
	},
	key: string,
) {
	let queue: Promise<unknown> = Promise.resolve();
	async function read(): Promise<Preferences> {
		const raw = await storage.getItem(key);
		if (!raw) return DEFAULT_PREFERENCES;
		try {
			return normalizePreferences(JSON.parse(raw)) ?? DEFAULT_PREFERENCES;
		} catch {
			// A successful read of malformed optional data can be repaired by an edit.
			return DEFAULT_PREFERENCES;
		}
	}
	return {
		read,
		write(patch: Partial<Preferences>) {
			const operation = queue
				.catch(() => {})
				.then(async () => {
					const next = { ...(await read()), ...patch };
					await storage.setItem(key, JSON.stringify(next));
				});
			queue = operation;
			return operation;
		},
	};
}
