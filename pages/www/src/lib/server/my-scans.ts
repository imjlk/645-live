import type {
	MyScanListItem,
	MyScanSummary,
	MyScansListInput,
	MyScanUpsertInput,
} from "@645/shared";
import { and, desc, eq } from "drizzle-orm";
import type { DrizzleClient } from "$lib/db";
import { memberScan } from "$lib/db/schema";
import { isClaimExpired } from "$lib/utils/claim-window.js";

export type MyScansService = ReturnType<typeof createMyScansService>;

function toIsoString(value: Date | string | null | undefined): string | null {
	if (!value) {
		return null;
	}

	if (value instanceof Date) {
		return value.toISOString();
	}

	const parsed = new Date(value);
	return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function toListItem(row: typeof memberScan.$inferSelect): MyScanListItem {
	const effectiveResultStatus =
		row.claimDeadlineAt && isClaimExpired(row.claimDeadlineAt)
			? "expired"
			: (row.resultStatus as MyScanListItem["resultStatus"]);

	return {
		id: row.id,
		ticketHash: row.ticketHash,
		qrData: row.qrData,
		round: row.round ?? null,
		gamesCount: row.gamesCount ?? null,
		resultStatus: effectiveResultStatus,
		lastCheckedAt: toIsoString(row.lastCheckedAt),
		winningGrade: row.winningGrade ?? null,
		claimStartAt: toIsoString(row.claimStartAt),
		claimDeadlineAt: toIsoString(row.claimDeadlineAt),
		summary:
			effectiveResultStatus === "expired" && row.round && row.gamesCount
				? `${row.round}회차 ${row.gamesCount}게임 (수령 기간 지남)`
				: row.summary,
		createdAt: toIsoString(row.createdAt) ?? new Date(0).toISOString(),
		updatedAt: toIsoString(row.updatedAt) ?? new Date(0).toISOString(),
	};
}

function parseOptionalDate(value: string | null | undefined): Date | null {
	if (!value) return null;
	const date = new Date(value);
	return Number.isNaN(date.getTime()) ? null : date;
}

function normalizeLimit(limit?: number): number {
	if (!limit || !Number.isFinite(limit)) {
		return 20;
	}

	return Math.max(1, Math.min(100, Math.floor(limit)));
}

export function createMyScansService(db: DrizzleClient) {
	return {
		async getSummary(userId: string): Promise<MyScanSummary> {
			const rows = await db
				.select({
					resultStatus: memberScan.resultStatus,
					claimDeadlineAt: memberScan.claimDeadlineAt,
					updatedAt: memberScan.updatedAt,
				})
				.from(memberScan)
				.where(eq(memberScan.userId, userId))
				.orderBy(desc(memberScan.updatedAt));

			let pendingResults = 0;
			let winningTickets = 0;

			for (const row of rows) {
				const isExpired =
					row.claimDeadlineAt && isClaimExpired(row.claimDeadlineAt);

				if (isExpired) {
					continue;
				}

				if (
					row.resultStatus === "unreleased" ||
					row.resultStatus === "unknown"
				) {
					pendingResults += 1;
				}

				if (row.resultStatus === "winner") {
					winningTickets += 1;
				}
			}

			return {
				totalTickets: rows.length,
				pendingResults,
				winningTickets,
				lastScannedAt: toIsoString(rows[0]?.updatedAt ?? null),
			};
		},

		async list(
			userId: string,
			input: MyScansListInput = {},
		): Promise<MyScanListItem[]> {
			const rows = await db
				.select()
				.from(memberScan)
				.where(eq(memberScan.userId, userId))
				.orderBy(desc(memberScan.updatedAt))
				.limit(normalizeLimit(input.limit));

			return rows.map(toListItem);
		},

		async upsertPending(
			userId: string,
			items: MyScanUpsertInput[],
		): Promise<{ syncedTicketHashes: string[] }> {
			const dedupedItems = Array.from(
				new Map(items.map((item) => [item.ticketHash, item])).values(),
			);

			const syncedTicketHashes: string[] = [];

			for (const item of dedupedItems) {
				// The row timestamps are required, so an unreadable scan time falls
				// back to the sync time (unchanged behavior); optional fields use null.
				const updatedAt = parseOptionalDate(item.scannedAt) ?? new Date();
				const lastCheckedAt = parseOptionalDate(item.lastCheckedAt);
				const claimStartAt = parseOptionalDate(item.claimStartAt);
				const claimDeadlineAt = parseOptionalDate(item.claimDeadlineAt);

				await db
					.insert(memberScan)
					.values({
						id: crypto.randomUUID(),
						userId,
						ticketHash: item.ticketHash,
						qrData: item.qrData,
						round: item.round ?? null,
						gamesCount: item.gamesCount ?? null,
						resultStatus: item.resultStatus,
						lastCheckedAt,
						winningGrade: item.winningGrade ?? null,
						claimStartAt,
						claimDeadlineAt,
						summary: item.summary,
						createdAt: updatedAt,
						updatedAt,
					})
					.onConflictDoUpdate({
						target: [memberScan.userId, memberScan.ticketHash],
						set: {
							qrData: item.qrData,
							round: item.round ?? null,
							gamesCount: item.gamesCount ?? null,
							resultStatus: item.resultStatus,
							lastCheckedAt,
							winningGrade: item.winningGrade ?? null,
							claimStartAt,
							claimDeadlineAt,
							summary: item.summary,
							updatedAt,
						},
					});

				syncedTicketHashes.push(item.ticketHash);
			}

			return { syncedTicketHashes };
		},

		async findByTicketHash(
			userId: string,
			ticketHash: string,
		): Promise<MyScanListItem | null> {
			const [row] = await db
				.select()
				.from(memberScan)
				.where(
					and(
						eq(memberScan.userId, userId),
						eq(memberScan.ticketHash, ticketHash),
					),
				)
				.limit(1);

			return row ? toListItem(row) : null;
		},
	};
}
