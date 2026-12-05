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
// MY_SCANS_UPSERT_BATCH_SIZE items per call.
export const MY_SCANS_UPSERT_BATCH_SIZE = 50;

type BoundedString<Max extends number> = string & tags.MaxLength<Max>;
type Timestamp = BoundedString<64>;

export type MyScanUpsertInput = {
	ticketHash: BoundedString<128>;
	qrData: BoundedString<1024>;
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

export type MyScansUpsertPendingInput = {
	items: MyScanUpsertInput[] & tags.MaxItems<50>;
};

export type MyScansUpsertPendingResult = {
	syncedTicketHashes: string[];
};
