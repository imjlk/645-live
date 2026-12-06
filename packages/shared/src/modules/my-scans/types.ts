import type { tags } from "typia";

export type MyScanResultStatus =
	| "winner"
	| "loser"
	| "unreleased"
	| "unknown"
	| "expired";

export type MyScanListItem = {
	id: string;
	ticketHash: string;
	qrData: string;
	round: number | null;
	gamesCount: number | null;
	resultStatus: MyScanResultStatus;
	lastCheckedAt: string | null;
	winningGrade: string | null;
	claimStartAt: string | null;
	claimDeadlineAt: string | null;
	summary: string;
	createdAt: string;
	updatedAt: string;
};

export type MyScanSummary = {
	totalTickets: number;
	pendingResults: number;
	winningTickets: number;
	lastScannedAt: string | null;
};

export type MyScansListInput = {
	limit?: number;
};

// Bounds keep one sync request small; the web client sends at most
// MY_SCANS_UPSERT_BATCH_SIZE items per call and keeps any item outside
// MY_SCAN_UPSERT_LIMITS local, so one record never holds back the rest.
// Keep the tag literals below equal to these values.
export const MY_SCANS_UPSERT_BATCH_SIZE = 50;
export const MY_SCAN_UPSERT_LIMITS = {
	ticketHash: 128,
	qrData: 2048,
	timestamp: 64,
	winningGrade: 32,
	summary: 500,
} as const;

type BoundedString<Max extends number> = string & tags.MaxLength<Max>;
type Timestamp = BoundedString<64>;

export type MyScanUpsertInput = {
	ticketHash: BoundedString<128>;
	qrData: BoundedString<2048>;
	scannedAt: Timestamp;
	round?: number | null;
	gamesCount?: number | null;
	resultStatus: MyScanResultStatus;
	lastCheckedAt?: Timestamp | null;
	winningGrade?: BoundedString<32> | null;
	claimStartAt?: Timestamp | null;
	claimDeadlineAt?: Timestamp | null;
	summary: BoundedString<500>;
};

export function fitsMyScanUpsertLimits(item: MyScanUpsertInput): boolean {
	const limits = MY_SCAN_UPSERT_LIMITS;
	const within = (value: string | null | undefined, max: number) =>
		value == null || value.length <= max;
	return (
		within(item.ticketHash, limits.ticketHash) &&
		within(item.qrData, limits.qrData) &&
		within(item.scannedAt, limits.timestamp) &&
		within(item.lastCheckedAt, limits.timestamp) &&
		within(item.winningGrade, limits.winningGrade) &&
		within(item.claimStartAt, limits.timestamp) &&
		within(item.claimDeadlineAt, limits.timestamp) &&
		within(item.summary, limits.summary)
	);
}

export type MyScansUpsertPendingInput = {
	items: MyScanUpsertInput[] & tags.MaxItems<50>;
};

export type MyScansUpsertPendingResult = {
	syncedTicketHashes: string[];
};
